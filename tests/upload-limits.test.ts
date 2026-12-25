import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { processAttachmentFiles } from "../lib/file-attachments.ts";
import { ACCOUNT_STORAGE_LIMIT, DAILY_LIMITS, abandonPermit, lockAccount, reservePermit, takeConverter, takeDailySlot, withinStorage } from "../lib/upload-limits.ts";

/** In-memory storage with the one property the limits rely on: an object that
 * already exists is not created again. */
function storage() {
	const objects = new Map<string, { size: number; created: number }>();
	const from = (bucket: string) => ({
		async list(folder: string) {
			const prefix = `${bucket}/${folder}/`;
			return { error: null, data: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({
				name: key.slice(prefix.length), created_at: new Date(value.created).toISOString(), metadata: { size: value.size },
			})) };
		},
		async upload(key: string) {
			if (objects.has(`${bucket}/${key}`)) return { error: { statusCode: "409" } };
			objects.set(`${bucket}/${key}`, { size: 2, created: Date.now() });
			return { error: null };
		},
		async remove(keys: string[]) {
			for (const key of keys) objects.delete(`${bucket}/${key}`);
			return { error: null };
		},
	});
	return { objects, admin: { storage: { from } } as unknown as Parameters<typeof withinStorage>[0] };
}

describe("upload limits", () => {
	it("counts the stored size of every file in both buckets", async () => {
		const { admin, objects } = storage();
		objects.set("study-pdfs/a/one.pdf", { size: ACCOUNT_STORAGE_LIMIT - 10, created: 0 });
		objects.set("study-powerpoints/a/two.pptx", { size: 10, created: 0 });
		assert.equal(await withinStorage(admin, "a"), true);
		assert.equal(await withinStorage(admin, "a", 1), false);
		assert.equal(await withinStorage(admin, "b", 1), true);
	});
	it("allows 30 uploads and 10 slide conversions a day", () => {
		assert.deepEqual(DAILY_LIMITS, { upload: 30, conversion: 10 });
	});
	it("holds the daily cap when requests arrive together, per account", async () => {
		const { admin } = storage();
		const taken = await Promise.all(Array.from({ length: 60 }, () => takeDailySlot(admin, "a", "upload")));
		assert.equal(taken.filter(Boolean).length, DAILY_LIMITS.upload);
		assert.equal(await takeDailySlot(admin, "b", "upload"), true);
	});
	it("lets one conversion run per account and replaces an abandoned lock once", async () => {
		const { admin, objects } = storage();
		const first = await Promise.all([lockAccount(admin, "a"), lockAccount(admin, "a")]);
		assert.equal(first.filter(Boolean).length, 1);
		for (const object of objects.values()) object.created = 0;
		const second = await Promise.all([lockAccount(admin, "a"), lockAccount(admin, "a")]);
		assert.equal(second.filter(Boolean).length, 1);
		await second.find(Boolean)!();
		assert.equal(objects.size, 0);
	});
	it("lets one conversion run per server", () => {
		const release = takeConverter();
		assert.ok(release);
		assert.equal(takeConverter(), null);
		release();
		takeConverter()!();
	});
});

const MB = 1024 * 1024;
const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;

describe("pending upload permits", () => {
	// An unused permit can still take the bucket's 50 MB, so five fill 250 MB.
	const fill = async (admin: Parameters<typeof reservePermit>[0], ids = ["1", "2", "3", "4", "5"]) => {
		for (const id of ids) assert.equal((await reservePermit(admin, "a", "pdf", id, 1)).state, "reserved");
	};
	it("counts each unused permit as a full-size file, per account", async () => {
		const { admin } = storage();
		await fill(admin);
		assert.equal((await reservePermit(admin, "a", "pdf", "6", 1)).state, "waiting");
		assert.equal((await reservePermit(admin, "b", "pdf", "7", 1)).state, "reserved");
	});
	it("holds when requests arrive together", async () => {
		const { admin } = storage();
		const results = await Promise.all(Array.from({ length: 20 }, (_, i) => reservePermit(admin, "a", "pdf", String(i), 1)));
		assert.ok(results.filter(result => result.state === "reserved").length <= 5);
	});
	it("says storage is full when the stored files alone leave no room", async () => {
		const { admin, objects } = storage();
		objects.set("study-pdfs/a/one.pdf", { size: ACCOUNT_STORAGE_LIMIT, created: 0 });
		assert.equal((await reservePermit(admin, "a", "pdf", "1", 1)).state, "full");
	});
	it("counts the real size once the file has arrived", async () => {
		const { admin, objects } = storage();
		await fill(admin);
		objects.set("study-pdfs/a/1.pdf", { size: 10, created: Date.now() });
		assert.equal((await reservePermit(admin, "a", "pdf", "6", 1)).state, "reserved");
	});
	it("treats a deck that was processed and removed as used", async () => {
		const { admin, objects } = storage();
		for (const id of ["1", "2", "3", "4", "5"]) await reservePermit(admin, "a", "pptx", id, 1);
		objects.set("study-powerpoints/a/1.json", { size: 10, created: Date.now() });
		assert.equal((await reservePermit(admin, "a", "pptx", "6", 1)).state, "reserved");
	});
	it("frees a failed upload at once and blocks its address", async () => {
		const { admin, objects } = storage();
		await fill(admin);
		await abandonPermit(admin, "a", "pdf", "3");
		assert.ok(objects.has("study-pdfs/a/3.pdf"), "the signed address must not accept a file later");
		assert.equal((await reservePermit(admin, "a", "pdf", "6", 1)).state, "reserved");
	});
	it("ignores a report for a permit the account does not hold", async () => {
		const { admin, objects } = storage();
		await abandonPermit(admin, "a", "pdf", "made-up");
		assert.equal(objects.size, 0);
	});
	it("frees uploads left unfinished for 15 minutes, only when the room is needed", async () => {
		const { admin, objects } = storage();
		await fill(admin);
		for (const object of objects.values()) object.created = minutesAgo(16);
		assert.equal((await reservePermit(admin, "a", "pdf", "6", 1)).state, "reserved");
		assert.ok(objects.has("study-pdfs/a/1.pdf"));
	});
	it("forgets permits whose two-hour address has expired", async () => {
		const { admin, objects } = storage();
		await fill(admin);
		for (const object of objects.values()) object.created = minutesAgo(130);
		assert.equal((await reservePermit(admin, "a", "pdf", "6", 1)).state, "reserved");
		assert.ok(![...objects.keys()].some(key => key.startsWith("study-pdfs/")));
	});
	it("can be cancelled before an address is issued", async () => {
		const { admin, objects } = storage();
		const reserved = await reservePermit(admin, "a", "pdf", "1", 1);
		assert.equal(reserved.state, "reserved");
		if (reserved.state === "reserved") await reserved.cancel();
		assert.equal(objects.size, 0);
	});
});

describe("a failed upload", () => {
	it("is reported so its space is freed", async (t) => {
		const reports: unknown[] = [];
		t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
			if (url === "https://upload.invalid/x") return new Response(null, { status: 500 });
			reports.push(JSON.parse(init.body as string));
			return Response.json({ available: true, id: "abc", url: "https://upload.invalid/x" });
		});
		const { errors } = await processAttachmentFiles([new File(["%PDF-"], "a.pdf", { type: "application/pdf" })], null);
		assert.equal(errors.length, 1);
		assert.deepEqual(reports.at(-1), { release: "abc" });
	});
});
