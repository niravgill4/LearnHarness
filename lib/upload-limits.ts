/** Per-account limits. They are kept in storage itself, so they hold across
 * server instances: creating an object that must not exist yet is atomic. */
import { POWERPOINT_BUCKET, POWERPOINT_LIMIT, POWERPOINT_MIME } from "./office-attachment.ts";
import { STUDY_PDF_BUCKET, STUDY_PDF_LIMIT } from "./study-pdf.ts";
import type { createAdminClient } from "./supabase/server.ts";

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

export const ACCOUNT_STORAGE_LIMIT = 250 * 1024 * 1024;
export const DAILY_LIMITS = { upload: 30, conversion: 10 };
// A signed upload address accepts the bucket's full size whatever was declared,
// so until it is used a permit holds that much.
const PERMIT_SIZE = Math.max(STUDY_PDF_LIMIT, POWERPOINT_LIMIT);
// Supabase signed upload addresses last two hours.
const PERMIT_MS = 125 * 60_000;
// An upload unfinished for this long gives up its space when it is needed.
const STALLED_MS = 15 * 60_000;
export const UPLOADS_PENDING = "Earlier uploads are still unfinished. Try again in 15 minutes.";
// Longer than the 300s a conversion may run.
export const LEASE_MS = 315_000;
export const STORAGE_FULL = "Your file storage is full, so this file was not accepted. You can delete files in Settings, under Profile & account.";
/** Stored objects no bigger than this only hold a place: no real PDF or deck is so small. */
export const CLOSED_MAX = 16;
export const DAILY_REACHED = "You've reached today's file limit. Try again tomorrow.";

export async function files(admin: Admin, bucket: string, userId: string) {
	const found = [];
	for (let offset = 0; ; offset += 1000) {
		const { data, error } = await admin.storage.from(bucket).list(userId, { limit: 1000, offset });
		if (error) throw error;
		found.push(...data);
		if (data.length < 1000) return found;
	}
}

/** Counted from the stored files' real sizes, not the sizes callers declared. */
export async function withinStorage(admin: Admin, userId: string, extra = 0) {
	let total = extra;
	for (const bucket of [STUDY_PDF_BUCKET, POWERPOINT_BUCKET])
		for (const file of await files(admin, bucket, userId)) total += Number(file.metadata?.size) || 0;
	return total <= ACCOUNT_STORAGE_LIMIT;
}

function exists(error: object) {
	const { status, statusCode, code } = error as { status?: number; statusCode?: string; code?: string };
	return status === 409 || statusCode === "409" || code === "ResourceAlreadyExists" || code === "KeyAlreadyExists";
}

/** True if the object was created, false if it already existed. */
async function create(admin: Admin, key: string) {
	const { error } = await admin.storage.from(POWERPOINT_BUCKET)
		.upload(key, "{}", { contentType: "application/json", cacheControl: "0", upsert: false });
	if (!error) return true;
	if (exists(error)) return false;
	throw error;
}

type Kind = "pdf" | "pptx";
const PERMIT = /^permit-(pdf|pptx)-(.+)\.json$/;
const permitName = (kind: Kind, id: string) => `permit-${kind}-${id}.json`;

async function drop(admin: Admin, userId: string, name: string) {
	const { error } = await admin.storage.from(POWERPOINT_BUCKET).remove([`${userId}/${name}`]);
	if (error) console.warn("Upload permit cleanup failed", error.name);
}

/** Puts a few bytes where the upload would go, so its address accepts nothing
 * later, then releases the space. Does nothing if the file has arrived. */
async function close(admin: Admin, userId: string, kind: Kind, id: string) {
	const { error } = await admin.storage.from(kind === "pdf" ? STUDY_PDF_BUCKET : POWERPOINT_BUCKET)
		.upload(`${userId}/${id}.${kind}`, "closed", { contentType: kind === "pdf" ? "application/pdf" : POWERPOINT_MIME, upsert: false });
	if (error && !exists(error)) throw error;
	await drop(admin, userId, permitName(kind, id));
}

/** The client's report that an upload failed. */
export async function abandonPermit(admin: Admin, userId: string, kind: Kind, id: string) {
	const held = await files(admin, POWERPOINT_BUCKET, userId);
	if (held.some(file => file.name === permitName(kind, id))) await close(admin, userId, kind, id);
}

/** Room for one upload: stored files, plus permits not yet used, plus this one.
 * The permit is recorded before counting, so requests arriving together see each
 * other. */
export async function reservePermit(admin: Admin, userId: string, kind: Kind, id: string, size: number) {
	const own = permitName(kind, id);
	await create(admin, `${userId}/${own}`);
	const cancel = () => drop(admin, userId, own);
	try {
		const decks = await files(admin, POWERPOINT_BUCKET, userId);
		const pdfs = await files(admin, STUDY_PDF_BUCKET, userId);
		const names = new Set([...decks.map(file => file.name), ...pdfs.map(file => file.name)]);
		const deckNames = new Set(decks.map(file => file.name));
		let total = size;
		for (const file of [...decks, ...pdfs]) total += Number(file.metadata?.size) || 0;
		if (total > ACCOUNT_STORAGE_LIMIT) {
			await cancel();
			return { state: "full" as const };
		}
		const pending: { kind: Kind; id: string; created: number }[] = [];
		for (const file of decks) {
			const match = PERMIT.exec(file.name);
			if (!match || file.name === own) continue;
			const [, type, other] = match as unknown as [string, Kind, string];
			const created = Date.parse(file.created_at ?? "");
			// A processed deck leaves its result in place of the source.
			const used = type === "pdf" ? names.has(`${other}.pdf`) : deckNames.has(`${other}.pptx`) || deckNames.has(`${other}.json`);
			if (used || Date.now() - created > PERMIT_MS) await drop(admin, userId, file.name);
			else pending.push({ kind: type, id: other, created });
		}
		let held = pending.length;
		for (const permit of pending.sort((a, b) => a.created - b.created)) {
			if (total + held * PERMIT_SIZE <= ACCOUNT_STORAGE_LIMIT || Date.now() - permit.created < STALLED_MS) break;
			await close(admin, userId, permit.kind, permit.id);
			held--;
		}
		if (total + held * PERMIT_SIZE <= ACCOUNT_STORAGE_LIMIT) return { state: "reserved" as const, cancel };
		await cancel();
		return { state: "waiting" as const };
	} catch (error) {
		await cancel();
		throw error;
	}
}

export async function takeDailySlot(admin: Admin, userId: string, kind: keyof typeof DAILY_LIMITS) {
	const prefix = `${kind}-${new Date().toISOString().slice(0, 10)}-`;
	const names = (await files(admin, POWERPOINT_BUCKET, userId)).map(file => file.name);
	const old = names.filter(name => name.startsWith(`${kind}-`) && !name.startsWith(prefix));
	if (old.length) await admin.storage.from(POWERPOINT_BUCKET).remove(old.map(name => `${userId}/${name}`));
	for (let slot = names.filter(name => name.startsWith(prefix)).length + 1; slot <= DAILY_LIMITS[kind]; slot++)
		if (await create(admin, `${userId}/${prefix}${slot}.json`)) return true;
	return false;
}

/** One conversion per account. Returns how to release it, or null if one is running. */
export async function lockAccount(admin: Admin, userId: string) {
	const locks = (await files(admin, POWERPOINT_BUCKET, userId)).flatMap(file => {
		const match = /^lock-(\d+)\.json$/.exec(file.name);
		return match ? [{ name: file.name, number: Number(match[1]), created: Date.parse(file.created_at ?? "") }] : [];
	});
	if (locks.some(lock => Date.now() - lock.created < LEASE_MS)) return null;
	// Numbered, so two callers replacing an abandoned lock still compete for one name.
	const key = `${userId}/lock-${Math.max(0, ...locks.map(lock => lock.number)) + 1}.json`;
	if (!await create(admin, key)) return null;
	return async () => {
		const { error } = await admin.storage.from(POWERPOINT_BUCKET)
			.remove([key, ...locks.map(lock => `${userId}/${lock.name}`)]);
		if (error) console.warn("Conversion lock cleanup failed", error.name);
	};
}

let converting = false;

/** One conversion per server: each can use about a gigabyte. */
export function takeConverter() {
	if (converting) return null;
	converting = true;
	return () => { converting = false; };
}
