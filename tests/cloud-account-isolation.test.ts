import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cloud-accounts-"));
const priorData = process.env.LH_DATA_DIR;
process.env.LH_DATA_DIR = root;
after(() => {
	if (priorData === undefined) delete process.env.LH_DATA_DIR; else process.env.LH_DATA_DIR = priorData;
	fs.rmSync(root, { recursive: true, force: true });
});

const { emit } = await import("../src/core/events.ts");
const { emitForAccount, userAuthStorage } = await import("../src/core/user-auth-context.ts");
const { eventsResponse } = await import("../src/server/events-stream.ts");
const { sessionAccess } = await import("../lib/supabase/session-access.ts");
const { restoreChatFromCloud } = await import("../lib/supabase/sync.ts");

type Row = { id: string; user_id: string; [key: string]: unknown };
/** Synthetic chats table: the equality filters and limit the code uses. */
function database(rows: Row[], fail = false) {
	return { from: () => {
		const filters: [string, unknown][] = [];
		const matches = () => rows.filter((row) => filters.every(([column, value]) => row[column] === value));
		const error = fail ? { message: "offline" } : null;
		const query = {
			select: () => query,
			eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
			limit: async (count: number) => ({ data: fail ? null : matches().slice(0, count), error }),
			maybeSingle: async () => ({ data: fail ? null : matches()[0] ?? null, error }),
		};
		return query;
	} } as any;
}
const row = (id: string, userId: string, text: string): Row => ({
	id, user_id: userId, title: text, kind: "teach", created_at: "2026-01-01", updated_at: "2026-01-01", record: { id, messages: [] },
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a session belongs to an account only when no other account holds its ID", async () => {
	const db = database([row("chat_a", "user_a", "A"), row("chat_b", "user_b", "B"), row("chat_dup", "user_a", "A"), row("chat_dup", "user_b", "B")]);
	assert.equal(await sessionAccess("user_a", "chat_a", db), "owned");
	assert.equal(await sessionAccess("user_b", "chat_a", db), "missing");
	assert.equal(await sessionAccess("user_a", "chat_none", db), "missing");
	assert.equal(await sessionAccess("user_a", "chat_dup", db), "missing");
	assert.equal(await sessionAccess("user_b", "chat_dup", db), "missing");
	assert.equal(await sessionAccess("user_a", "chat_a", database([], true)), "error");
	assert.equal(await sessionAccess("user_a", "chat_a", null), "error", "without a service client nothing is assumed");
});

test("restoring a session refuses an ID held by two accounts", async () => {
	const db = database([row("chat_a", "user_a", "A"), row("chat_dup", "user_a", "A"), row("chat_dup", "user_b", "B")]);
	const access = (userId: string, chatId: string) => sessionAccess(userId, chatId, db);
	assert.equal((await restoreChatFromCloud("chat_a", "user_a", db, access))?.title, "A");
	assert.equal(await restoreChatFromCloud("chat_a", "user_b", db, access), null);
	assert.equal(await restoreChatFromCloud("chat_dup", "user_a", db, access), null);
	assert.equal(await restoreChatFromCloud("chat_dup", "user_b", db, access), null);
});

test("each account's event stream carries only its own events, in order", async () => {
	const owners: Record<string, string> = { chat_a: "user_a", chat_b: "user_b" };
	const open = (userId: string) => {
		const received: string[] = [];
		const response = eventsResponse({ userId, ownsSession: async (id) => {
			if (id === "chat_error") throw new Error("offline");
			// A slow lookup must not let a later event overtake it.
			await new Promise((resolve) => setTimeout(resolve, 5));
			return owners[id] === userId;
		} });
		const reader = response.body!.getReader();
		void (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; received.push(new TextDecoder().decode(value)); } })();
		return { received, close: () => reader.cancel() };
	};
	const a = open("user_a"), b = open("user_b");

	emit("turn-started", { chatId: "chat_a" }); // no account: decided by ownership
	emitForAccount("user_a", () => emit("chats-changed", {}));
	userAuthStorage.run({ userId: "user_b", keys: {} }, () => emit("activity-changed", {}));
	emit("jobs-changed", { chatId: "chat_b" });
	// Nobody can be shown to own these, so nobody gets them.
	emit("chats-changed", {});
	emit("jobs-changed", {});
	emit("record-changed", { chatId: "chat_error" });
	emit("plugin-message", { pluginId: "p", topic: "t", data: "private" });
	emit("plugins-changed", {});
	await settle(); await settle();

	const names = (frames: string[]) => frames.map((frame) => /event: (\S+)/.exec(frame)![1]);
	assert.deepEqual(names(a.received), ["turn-started", "chats-changed", "plugins-changed"]);
	assert.deepEqual(names(b.received), ["activity-changed", "jobs-changed", "plugins-changed"]);
	assert.doesNotMatch(a.received.join(""), /chat_b/);
	assert.doesNotMatch(b.received.join(""), /chat_a/);
	await a.close(); await b.close();
});

test("local mode still broadcasts every event", async () => {
	const reader = eventsResponse().body!.getReader();
	emit("chats-changed", {});
	assert.match(new TextDecoder().decode((await reader.read()).value), /event: chats-changed/);
	await reader.cancel();
});
