/** The Knowledge map's practice results, locally and for two made-up accounts
 * on one shared server. Nothing here reaches a network. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-practice-route-"));
process.env.LH_DATA_DIR = path.join(root, "data");
delete process.env.LH_DESKTOP_SERVER; delete process.env.LH_DESKTOP_API_SECRET;

// The one seam: every route builds its account client through this module.
const seam = globalThis as typeof globalThis & { __accountClient?: () => unknown };
registerHooks({
	resolve: (specifier, context, next) => specifier === "@/lib/supabase/server" || (specifier === "./server" && context.parentURL?.includes("/lib/supabase/"))
		? { url: "data:text/javascript,export const createClient=async()=>globalThis.__accountClient();export const createAdminClient=()=>null;", shortCircuit: true }
		: next(specifier, context),
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

type Row = { id: string; user_id: string; kind: string; title: string; record: { messages: unknown[] } };
let rows: Row[] = [];
let failing = false;
const local = () => { seam.__accountClient = () => null; };
/** A database that returns every account's rows unless the query narrows them. */
function signedIn(userId: string | null) {
	seam.__accountClient = () => ({
		auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
		from: (table: string) => {
			assert.equal(table, "chats");
			const filters: [string, unknown][] = [];
			let window: [number, number] = [0, 999];
			const query = {
				select: () => query,
				eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
				order: () => query,
				range: (from: number, to: number) => { window = [from, to]; return query; },
				then: (resolve: (value: unknown) => unknown) => {
					const matched = rows.filter((row) => filters.every(([column, value]) => row[column as keyof Row] === value))
						.sort((a, b) => a.id.localeCompare(b.id)).slice(window[0], window[1] + 1)
						.map((row) => ({ id: row.id, title: row.title, messages: row.record.messages }));
					return Promise.resolve(failing ? { data: null, error: { message: "offline" } } : { data: matched, error: null }).then(resolve);
				},
			};
			return query;
		},
	});
}

const session = (tag: string) => [
	{ id: `a-${tag}`, role: "assistant", timestamp: 1, content: [{ type: "toolCall", id: `p-${tag}`, name: "problem", arguments: { statement: "SECRET", modelSolution: "SECRET", target: [`idea-${tag}`] } }] },
	{ id: `r-${tag}`, role: "toolResult", toolCallId: `p-${tag}`, toolName: "problem", content: [], isError: false, timestamp: 2 },
	{ id: `b-${tag}`, role: "assistant", timestamp: 3, content: [{ type: "toolCall", id: `c-${tag}`, name: "conclude", arguments: { outcome: "solved", verdict: "SECRET" } }] },
	{ id: `s-${tag}`, role: "toolResult", toolCallId: `c-${tag}`, toolName: "conclude", content: [], isError: false, timestamp: 4 },
];
const row = (id: string, user: string, kind = "practice"): Row => ({ id, user_id: user, kind, title: `Title ${id}`, record: { messages: session(id) } });

local();
const { GET } = await import("../app/api/graph/practice/route.ts");
const { stores } = await import("../src/server/index.ts");
const read = async () => {
	const response = await GET();
	return { status: response.status, text: await response.clone().text(), body: await response.json() as { results?: { chatId: string; chatTitle: string }[] } };
};
beforeEach(() => { rows = []; failing = false; });

test("local mode reads the owner's saved practice sessions", async () => {
	local();
	const chat = stores.chatStore.createChat("Limits drill", "practice");
	stores.chatStore.saveMessages(chat.id, session("local") as never);
	const teaching = stores.chatStore.createChat("A lesson");
	stores.chatStore.saveMessages(teaching.id, session("teach") as never);
	const { status, body, text } = await read();
	assert.equal(status, 200);
	assert.deepEqual(body.results, [{ targets: ["idea-local"], mark: "solved", at: 3, chatId: chat.id, chatTitle: "Limits drill" }]);
	assert.ok(!text.includes("SECRET"), "no problem, solution or verdict leaves the server");
});

test("each account sees only its own results", async () => {
	rows = [row("a1", "user_a"), row("b1", "user_b"), row("a2", "user_a", "teach")];
	signedIn("user_a");
	assert.deepEqual((await read()).body.results?.map((r) => r.chatId), ["a1"]);
	signedIn("user_b");
	assert.deepEqual((await read()).body.results?.map((r) => r.chatId), ["b1"]);
	signedIn("user_c");
	assert.deepEqual((await read()).body.results, []);
});

test("every page of an account's sessions is read", async () => {
	rows = Array.from({ length: 230 }, (_, i) => row(`s${String(i).padStart(3, "0")}`, "user_a"));
	signedIn("user_a");
	assert.equal((await read()).body.results?.length, 230);
});

test("a signed-out or failed request never falls back to the server's sessions", async () => {
	signedIn(null);
	const anonymous = await read();
	assert.equal(anonymous.status, 401);
	assert.ok(!anonymous.text.includes("idea-local"));
	signedIn("user_a");
	failing = true;
	const offline = await read();
	assert.equal(offline.status, 503);
	assert.ok(!offline.text.includes("idea-local"));
});
