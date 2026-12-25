/** Copies of cloud sessions on a shared server's disk. Synthetic accounts and an
 * in-memory account database; nothing here reaches a network. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-session-copies-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://accounts.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fixture-anon";
delete process.env.LH_DESKTOP_SERVER; delete process.env.LH_DESKTOP_API_SECRET;

const seam = globalThis as typeof globalThis & { __client?: () => unknown; __admin?: () => unknown };
registerHooks({
	resolve: (specifier, context, next) => {
		if (specifier === "@/lib/supabase/server" || (specifier === "./server" && context.parentURL?.includes("/lib/supabase/")))
			return { url: "data:text/javascript,export const createClient=async()=>globalThis.__client();export const createAdminClient=()=>globalThis.__admin();", shortCircuit: true };
		if (specifier === "next/headers") return { url: "data:text/javascript,export const cookies=async()=>({getAll:()=>[],delete(){}});", shortCircuit: true };
		return next(specifier, context);
	},
});
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("no network in tests"); };
after(() => { globalThis.fetch = originalFetch; fs.rmSync(root, { recursive: true, force: true }); });

type Row = { id: string; user_id: string; record?: unknown };
let rows: Row[] = [];
let images: string[] = [];
let deleted: string[] = [];
let failure: { images?: boolean; account?: boolean } = {};
function database() {
	const filters: [string, unknown][] = [];
	const found = () => rows.filter((row) => filters.every(([key, value]) => row[key as keyof Row] === value));
	const query: Record<string, unknown> = {
		eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
		single: async () => ({ data: found()[0] ?? null, error: null }),
		maybeSingle: async () => ({ data: found()[0] ?? null, error: null }),
		then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: found(), error: null }).then(resolve),
	};
	for (const method of ["select", "order", "limit", "in", "insert", "update", "upsert", "delete"]) query[method] = () => query;
	return query;
}
const admin = {
	from: () => database(),
	auth: { admin: { deleteUser: async (id: string) => {
		if (failure.account) return { error: { message: "offline" } };
		deleted.push(id); rows = rows.filter((row) => row.user_id !== id);
		return { error: null };
	} } },
	storage: { from: (bucket: string) => ({
		list: async (folder: string, { limit }: { limit: number }) => failure.images
			? { data: null, error: { message: "offline" } }
			: { data: images.filter((name) => name.startsWith(`${bucket}/${folder}/`)).slice(0, limit).map((name) => ({ name: name.split("/").at(-1) })), error: null },
		remove: async (names: string[]) => { images = images.filter((name) => !names.some((gone) => name === `${bucket}/${gone}`)); return { data: [], error: null }; },
	}) },
};
seam.__admin = () => admin;
const signIn = (userId: string) => { seam.__client = () => ({ from: () => database(), auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }), signOut: async () => ({}) } }); };

const server = await import("../src/server/index.ts");
const { emitForAccount } = await import("../src/core/user-auth-context.ts");
const { sessionAccess } = await import("../lib/supabase/session-access.ts");
const { restoreChatFromCloud } = await import("../lib/supabase/sync.ts");
const { pluginCallRefusal } = await import("../lib/supabase/plugin-access.ts");
const { DELETE } = await import("../app/api/account/route.ts");
const { PATHS } = await import("../config.ts");

const file = (id: string) => path.join(PATHS.chats, `${id}.json`);
const session = (userId: string, title: string) => {
	const chat = emitForAccount(userId, () => server.createChat(title));
	rows.push({ id: chat.id, user_id: userId, record: chat });
	return chat;
};
const job = (chatId: string) => server.stores.jobStore.createJob({ kind: "research" as never, chatId, toolCallId: `call_${chatId}` });
beforeEach(() => { rows = []; images = []; deleted = []; failure = {}; });

test("an account keeps its own copy, and a copy survives edits as its owner's", async () => {
	const chat = session("user_a", "Mine");
	server.stores.chatStore.renameChat(chat.id, "Renamed");
	assert.equal(await sessionAccess("user_a", chat.id), "owned");
	assert.equal(server.getChat(chat.id)?.title, "Renamed");
});

test("claiming a deleted session's ID never exposes the copy left on the server", async () => {
	for (const check of [
		(id: string) => sessionAccess("user_b", id),
		async (id: string) => await pluginCallRefusal(seam.__client!() as never, { input: { sessionId: id } }) ?? "owned",
	]) {
		const chat = session("user_a", "Private to user_a");
		const work = job(chat.id);
		rows = [{ id: chat.id, user_id: "user_b" }];
		signIn("user_b");
		assert.equal(await check(chat.id), "owned");
		assert.equal(server.getChat(chat.id), null, "the earlier account's transcript is gone");
		assert.equal(server.stores.jobStore.getJob(work.id), null, "and so is its background work");
	}
});

test("a copy with no recorded owner is not trusted, and a restore records one", async () => {
	const chat = server.createChat("Unknown owner");
	rows = [{ id: chat.id, user_id: "user_b", record: { ...chat, accountId: "user_a", title: "From the cloud" } }];
	const restored = await restoreChatFromCloud(chat.id, "user_b", admin as never);
	assert.equal(server.getChat(chat.id), null);
	assert.ok(restored);
	server.restoreChatRecord(restored, true);
	assert.equal(await sessionAccess("user_b", chat.id), "owned");
	assert.ok(server.getChat(chat.id), "the restored copy belongs to the caller");
});

test("a refused caller cannot make the server drop someone else's copy", async () => {
	const chat = session("user_a", "Kept");
	assert.equal(await sessionAccess("user_b", chat.id), "missing");
	assert.ok(fs.existsSync(file(chat.id)));
});

test("deleting an account removes its copies, work and notebook images only", async () => {
	const mine = session("user_a", "Mine"), other = session("user_b", "Other");
	const orphan = emitForAccount("user_a", () => server.createChat("Row already gone"));
	const legacy = server.createChat("Before owners were recorded");
	rows.push({ id: legacy.id, user_id: "user_a" });
	const work = job(mine.id);
	const controller = new AbortController();
	const { registerJobAbort } = await import("../src/agent/subagents/aborts.ts");
	registerJobAbort(work.id, controller);
	images = [...Array.from({ length: 150 }, (_, index) => `notebook-assets/user_a/${index}`), "notebook-assets/user_b/kept"];
	signIn("user_a");
	assert.equal((await DELETE()).status, 200);
	assert.deepEqual(deleted, ["user_a"]);
	for (const chat of [mine, orphan, legacy]) assert.equal(fs.existsSync(file(chat.id)), false, chat.title);
	assert.equal(server.stores.jobStore.getJob(work.id), null);
	assert.equal(controller.signal.aborted, true, "running work stops");
	assert.ok(server.getChat(other.id));
	assert.deepEqual(images, ["notebook-assets/user_b/kept"]);
});

test("a failed account deletion keeps the sessions", async () => {
	const chat = session("user_a", "Still here");
	signIn("user_a");
	failure = { images: true };
	assert.equal((await DELETE()).status, 503);
	failure = { account: true };
	assert.equal((await DELETE()).status, 500);
	assert.deepEqual(deleted, []);
	assert.ok(server.getChat(chat.id));
});
