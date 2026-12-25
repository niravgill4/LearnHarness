import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACCOUNT_STORAGE_LIMIT, DAILY_LIMITS, lockAccount, takeConverter, takeDailySlot, withinStorage } from "../lib/upload-limits.ts";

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
