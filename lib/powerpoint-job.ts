import { POWERPOINT_BUCKET, POWERPOINT_LIMIT, POWERPOINT_MIME } from "./office-attachment";
import { parseOffice } from "./isolated-parse";
import { DeckTooLargeError, renderPowerPoint } from "./powerpoint-render";
import { STUDY_PDF_BUCKET } from "./study-pdf";
import type { createAdminClient } from "./supabase/server";

type AdminClient = NonNullable<ReturnType<typeof createAdminClient>>;
type Result = { renderedId: string; text: string; error?: never } | { error: string };
type Claim = { kind: "missing" | "processing" | "claimed" } | { kind: "finished"; result: Result };

// Each immutable attempt marker is a lease longer than the 300s worker.
// Exclusively creating a marker prevents two invocations rendering one deck.
const LEASE_MS = 315_000;
const MAX_ATTEMPTS = 2;
const JSON_OPTIONS = { contentType: "application/json", cacheControl: "0", upsert: false };
const INVALID_DECK = "Could not render these slides. Check that the PowerPoint opens without a password.";
const RENDER_UNAVAILABLE = "Slide rendering could not finish. Please attach the deck again.";

function missing(error: { status?: number; statusCode?: string; code?: string }) {
	return error.status === 404 || error.statusCode === "404" || error.code === "NoSuchKey";
}

function duplicate(error: { status?: number; statusCode?: string; code?: string }) {
	return error.status === 409 || error.statusCode === "409" ||
		error.code === "ResourceAlreadyExists" || error.code === "KeyAlreadyExists";
}

async function readResult(bucket: ReturnType<AdminClient["storage"]["from"]>, key: string) {
	const { data, error } = await bucket.download(key + ".json");
	if (error && missing(error)) return null;
	if (error) throw error;
	return JSON.parse(await data.text()) as Result;
}

async function finish(bucket: ReturnType<AdminClient["storage"]["from"]>, key: string, result: Result) {
	const { error } = await bucket.upload(key + ".json", JSON.stringify(result), JSON_OPTIONS);
	if (error && !duplicate(error)) throw error;
	// Overwritten rather than removed: an empty path would let the upload address be used again.
	const { error: cleanup } = await bucket.upload(key + ".pptx", "done", { contentType: POWERPOINT_MIME, upsert: true });
	if (cleanup) console.warn("PowerPoint source cleanup failed", cleanup.name);
}

export function finishedPowerPoint(admin: AdminClient, userId: string, id: string) {
	return readResult(admin.storage.from(POWERPOINT_BUCKET), userId + "/" + id);
}

export function rejectPowerPoint(admin: AdminClient, userId: string, id: string, error: string) {
	return finish(admin.storage.from(POWERPOINT_BUCKET), userId + "/" + id, { error });
}

export async function claimPowerPoint(admin: AdminClient, userId: string, id: string): Promise<Claim> {
	const bucket = admin.storage.from(POWERPOINT_BUCKET);
	const key = userId + "/" + id;
	const result = await readResult(bucket, key);
	if (result) return { kind: "finished", result };

	const { error: sourceError } = await bucket.info(key + ".pptx");
	if (sourceError) {
		if (!missing(sourceError)) throw sourceError;
		// A worker might have published the result and removed the original.
		const finished = await readResult(bucket, key);
		return finished ? { kind: "finished", result: finished } : { kind: "missing" };
	}

	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		const marker = key + ".attempt-" + attempt + ".json";
		const { data, error } = await bucket.info(marker);
		if (data) {
			if (Date.now() - Date.parse(data.createdAt) < LEASE_MS) return { kind: "processing" };
			continue;
		}
		if (!missing(error)) throw error;
		const { error: claimError } = await bucket.upload(marker, "{}", JSON_OPTIONS);
		if (!claimError) return { kind: "claimed" };
		if (duplicate(claimError)) return { kind: "processing" };
		throw claimError;
	}

	const failed = { error: RENDER_UNAVAILABLE };
	await finish(bucket, key, failed);
	return { kind: "finished", result: failed };
}

export async function renderClaimedPowerPoint(admin: AdminClient, userId: string, id: string) {
	const bucket = admin.storage.from(POWERPOINT_BUCKET);
	const pdfs = admin.storage.from(STUDY_PDF_BUCKET);
	const key = userId + "/" + id;
	try {
		const { data: file, error } = await bucket.download(key + ".pptx");
		if (error) throw error;
		if (!file.size || file.size > POWERPOINT_LIMIT) {
			await finish(bucket, key, { error: "Choose a PowerPoint up to 50 MB." });
			return;
		}
		const bytes = Buffer.from(await file.arrayBuffer());
		const signal = AbortSignal.timeout(275_000);
		let text;
		try {
			({ text } = await parseOffice(bytes, "slides.pptx", signal, false));
		} catch (error) {
			// A busy server says nothing about the deck: keep it for the next poll.
			if (error instanceof Error && error.message.startsWith("Document reading is busy")) throw error;
			const message = error instanceof Error && /^This (?:PowerPoint|Office document|document) /.test(error.message)
				? error.message : INVALID_DECK;
			await finish(bucket, key, { error: message });
			return;
		}
		const pdf = await renderPowerPoint(bytes, signal, 205_000);
		const source = await bucket.info(key + ".pptx");
		if (source.error) throw source.error;
		const saved = await pdfs.upload(key + ".pdf", pdf, { contentType: "application/pdf", cacheControl: "0" });
		if (saved.error && !duplicate(saved.error)) throw saved.error;
		await finish(bucket, key, { renderedId: id, text });
	} catch (error) {
		if (error instanceof DeckTooLargeError) return finish(bucket, key, { error: error.message });
		// Leave the original and the lease in place. The next poll can reclaim
		// interrupted work once this invocation can no longer write a result.
		console.error("PowerPoint background rendering failed", error instanceof Error ? error.name : "Unknown");
	}
}
