import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FILE_DELETED, deleteStoredFile, listStoredFiles } from "../lib/stored-files.ts";
import { reservePermit, withinStorage } from "../lib/upload-limits.ts";

const MB = 1024 * 1024;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const hoursAgo = (hours: number) => Date.now() - hours * 3_600_000;

/** In-memory storage that keeps each object's size and body. */
function storage(seed: Record<string, number | { size: number; created: number }>) {
	const objects = new Map(Object.entries(seed).map(([key, value]) =>
		[key, typeof value === "number" ? { created: hoursAgo(24), body: "", size: value } : { body: "", ...value }]));
	const from = (bucket: string) => ({
		async list(folder: string) {
			const prefix = `${bucket}/${folder}/`;
			return { error: null, data: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({
				name: key.slice(prefix.length), created_at: new Date(value.created).toISOString(), metadata: { size: value.size },
			})) };
		},
		async upload(key: string, body: string, options: { upsert?: boolean }) {
			const full = `${bucket}/${key}`;
			if (objects.has(full) && !options.upsert) return { error: { statusCode: "409" } };
			objects.set(full, { size: body.length, body, created: objects.get(full)?.created ?? Date.now() });
			return { error: null };
		},
		async remove(keys: string[]) {
			for (const key of keys) objects.delete(`${bucket}/${key}`);
			return { error: null };
		},
	});
	return { objects, admin: { storage: { from } } as unknown as Parameters<typeof listStoredFiles>[0] };
}

describe("stored files", () => {
	it("lists this account's PDFs, converted slides and unfinished decks, without bookkeeping", async () => {
		const { admin } = storage({
			[`study-pdfs/a/${A}.pdf`]: 3 * MB,
			[`study-powerpoints/a/${A}.json`]: 200,
			[`study-powerpoints/a/${A}.pptx`]: 4,
			[`study-powerpoints/a/${B}.pptx`]: 2 * MB,
			[`study-powerpoints/a/upload-2026-12-25-1.json`]: 2,
			[`study-pdfs/b/${B}.pdf`]: MB,
		});
		const { files, used } = await listStoredFiles(admin, "a");
		assert.deepEqual(files.map(file => [file.id, file.kind, file.size]).sort(), [[A, "slides", 3 * MB], [B, "slides", 2 * MB]]);
		assert.equal(used, 5 * MB + 206);
	});
	it("frees the space but keeps the path taken, so the upload address can't be used again", async () => {
		const { admin, objects } = storage({ [`study-pdfs/a/${A}.pdf`]: 250 * MB });
		assert.equal(await deleteStoredFile(admin, "a", A), "deleted");
		assert.equal(await withinStorage(admin, "a", 200 * MB), true);
		assert.ok(objects.has(`study-pdfs/a/${A}.pdf`));
		assert.deepEqual((await listStoredFiles(admin, "a")).files, []);
		assert.equal(objects.size, 1);
		assert.equal((await reservePermit(admin, "a", "pdf", B, MB)).state, "reserved");
	});
	it("erases a deck's slide text and leftover source", async () => {
		const { admin, objects } = storage({
			[`study-pdfs/a/${A}.pdf`]: MB,
			[`study-powerpoints/a/${A}.json`]: 200,
			[`study-powerpoints/a/${A}.pptx`]: MB,
		});
		assert.equal(await deleteStoredFile(admin, "a", A), "deleted");
		assert.deepEqual(JSON.parse(objects.get(`study-powerpoints/a/${A}.json`)!.body), { error: FILE_DELETED });
		assert.equal(objects.get(`study-powerpoints/a/${A}.pptx`)!.body, "done");
		assert.equal(objects.get(`study-pdfs/a/${A}.pdf`)!.body, "closed");
	});
	it("waits for a running conversion, but not a finished or abandoned one", async () => {
		const running = storage({
			[`study-powerpoints/a/${A}.pptx`]: MB,
			[`study-powerpoints/a/${A}.attempt-1.json`]: { size: 2, created: Date.now() },
		});
		assert.equal(await deleteStoredFile(running.admin, "a", A), "busy");
		const stalled = storage({
			[`study-powerpoints/a/${A}.pptx`]: MB,
			[`study-powerpoints/a/${A}.attempt-1.json`]: 2,
		});
		assert.equal(await deleteStoredFile(stalled.admin, "a", A), "deleted");
	});
	it("touches nothing of another account's or already deleted", async () => {
		const { admin, objects } = storage({ [`study-pdfs/b/${A}.pdf`]: MB });
		assert.equal(await deleteStoredFile(admin, "a", A), "missing");
		assert.equal(objects.get(`study-pdfs/b/${A}.pdf`)!.size, MB);
		assert.equal(await deleteStoredFile(admin, "b", A), "deleted");
		assert.equal(await deleteStoredFile(admin, "b", A), "missing");
	});
});
