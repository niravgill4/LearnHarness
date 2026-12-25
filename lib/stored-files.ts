/** A student's uploaded files: listing them and deleting one. */
import { POWERPOINT_BUCKET, POWERPOINT_MIME } from "./office-attachment.ts";
import { STUDY_PDF_BUCKET } from "./study-pdf.ts";
import type { createAdminClient } from "./supabase/server.ts";
import { ACCOUNT_STORAGE_LIMIT, CLOSED_MAX, LEASE_MS, files } from "./upload-limits.ts";

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;
export type StoredFile = { id: string; kind: "pdf" | "slides"; size: number; uploadedAt: string | null };

const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const PDF = new RegExp(`^(${ID})\\.pdf$`);
const DECK = new RegExp(`^(${ID})\\.pptx$`);
export const FILE_DELETED = "This file was deleted.";

type Listed = Awaited<ReturnType<typeof files>>[number];
const size = (file: Listed) => Number(file.metadata?.size) || 0;
/** A few bytes left in place of a file are not a file. */
const present = (file: Listed) => size(file) > CLOSED_MAX;

async function account(admin: Admin, userId: string) {
	const [pdfs, decks] = await Promise.all([
		files(admin, STUDY_PDF_BUCKET, userId), files(admin, POWERPOINT_BUCKET, userId),
	]);
	return { pdfs, decks };
}

export async function listStoredFiles(admin: Admin, userId: string) {
	const { pdfs, decks } = await account(admin, userId);
	const found = new Map<string, StoredFile>();
	const add = (file: Listed, id: string, kind: StoredFile["kind"]) => {
		const known = found.get(id);
		if (known) known.size += size(file);
		else found.set(id, { id, kind, size: size(file), uploadedAt: file.created_at ?? null });
	};
	// A deck that never finished converting still holds its upload.
	for (const file of decks) {
		const id = DECK.exec(file.name)?.[1];
		if (id && present(file)) add(file, id, "slides");
	}
	for (const file of pdfs) {
		const id = PDF.exec(file.name)?.[1];
		// A converted deck keeps a result beside its source.
		if (id && present(file)) add(file, id, decks.some(deck => deck.name === `${id}.json`) ? "slides" : "pdf");
	}
	const used = [...pdfs, ...decks].reduce((total, file) => total + size(file), 0);
	return {
		files: [...found.values()].sort((a, b) => (b.uploadedAt ?? "").localeCompare(a.uploadedAt ?? "")),
		used,
		limit: ACCOUNT_STORAGE_LIMIT,
	};
}

/** Each file is overwritten with a few bytes rather than removed: an empty path
 * would let its upload address be used again, past the limits. */
export async function deleteStoredFile(admin: Admin, userId: string, id: string): Promise<"deleted" | "missing" | "busy"> {
	const { pdfs, decks } = await account(admin, userId);
	const pdf = pdfs.find(file => file.name === `${id}.pdf` && present(file));
	const deck = decks.find(file => file.name === `${id}.pptx`);
	const source = deck && present(deck) ? deck : undefined;
	if (!pdf && !source) return "missing";
	const finished = decks.some(file => file.name === `${id}.json`);
	// A running conversion would write the file back.
	const converting = !finished && decks.some(file => file.name.startsWith(`${id}.attempt-`) &&
		Date.now() - Date.parse(file.created_at ?? "") < LEASE_MS);
	if (converting) return "busy";

	const replace = async (bucket: string, name: string, body: string, contentType: string) => {
		const { error } = await admin.storage.from(bucket)
			.upload(`${userId}/${name}`, body, { contentType, cacheControl: "0", upsert: true });
		if (error) throw error;
	};
	// The result holds the slides' text, and answers a page still waiting for them.
	if (deck || finished)
		await replace(POWERPOINT_BUCKET, `${id}.json`, JSON.stringify({ error: FILE_DELETED }), "application/json");
	if (source) await replace(POWERPOINT_BUCKET, `${id}.pptx`, "done", POWERPOINT_MIME);
	if (pdf) await replace(STUDY_PDF_BUCKET, `${id}.pdf`, "closed", "application/pdf");
	return "deleted";
}
