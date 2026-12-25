/** Per-account limits. They are kept in storage itself, so they hold across
 * server instances: creating an object that must not exist yet is atomic. */
import { POWERPOINT_BUCKET } from "./office-attachment.ts";
import { STUDY_PDF_BUCKET } from "./study-pdf.ts";
import type { createAdminClient } from "./supabase/server.ts";

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

export const ACCOUNT_STORAGE_LIMIT = 250 * 1024 * 1024;
export const DAILY_LIMITS = { upload: 10, conversion: 10 };
// Longer than the 300s a conversion may run.
const LEASE_MS = 315_000;
export const STORAGE_FULL = "Your file storage is full, so this file was not accepted.";
export const DAILY_REACHED = "You've reached today's file limit. Try again tomorrow.";

async function files(admin: Admin, bucket: string, userId: string) {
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

/** True if the object was created, false if it already existed. */
async function create(admin: Admin, key: string) {
	const { error } = await admin.storage.from(POWERPOINT_BUCKET)
		.upload(key, "{}", { contentType: "application/json", cacheControl: "0", upsert: false });
	if (!error) return true;
	const { status, statusCode, code } = error as { status?: number; statusCode?: string; code?: string };
	if (status === 409 || statusCode === "409" || code === "ResourceAlreadyExists" || code === "KeyAlreadyExists") return false;
	throw error;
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
