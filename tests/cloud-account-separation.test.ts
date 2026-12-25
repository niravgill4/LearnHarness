/** Two made-up accounts on one shared server. Each check drives a real route or
 * module with a synthetic account database; nothing here reaches a network. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-account-separation-"));
process.env.LH_DATA_DIR = path.join(root, "data");
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://accounts.invalid";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fixture-anon";
process.env.OPENAI_API_KEY = "fixture-operator-openai";
delete process.env.LH_DESKTOP_SERVER; delete process.env.LH_DESKTOP_API_SECRET;
fs.writeFileSync(process.env.LH_AUTH_FILE, JSON.stringify({ ANTHROPIC_API_KEY: "fixture-operator-anthropic" }), { mode: 0o600 });
fs.writeFileSync(path.join(root, "xai-credentials.json"), JSON.stringify({ version: 1, allowBackgroundUse: true, connectionId: "00000000-0000-4000-8000-000000000001", credential: { type: "oauth", access: "fixture-operator-xai", refresh: "fixture-refresh", expires: Date.now() + 3600000 } }), { mode: 0o600 });

// The one seam: every route builds its account client through this module.
const seam = globalThis as typeof globalThis & { __accountClient?: () => unknown };
registerHooks({
	resolve: (specifier, context, next) => specifier === "@/lib/supabase/server" || (specifier === "./server" && context.parentURL?.includes("/lib/supabase/"))
		? { url: "data:text/javascript,export const createClient=async()=>globalThis.__accountClient();export const createAdminClient=()=>null;", shortCircuit: true }
		: next(specifier, context),
});
const originalFetch = globalThis.fetch;
const requests: string[] = [];
globalThis.fetch = async (input) => { requests.push(String(input instanceof Request ? input.url : input)); throw new Error("no network in tests"); };
after(() => { globalThis.fetch = originalFetch; fs.rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { requests.length = 0; });

type Tables = Record<string, { data?: unknown; error?: unknown }>;
function signedIn(userId: string | null, tables: Tables = {}) {
	seam.__accountClient = () => ({
		auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
		from: (table: string) => {
			const result = { data: null, error: null, ...tables[table] };
			const query: Record<string, unknown> = {
				single: async () => result, maybeSingle: async () => result,
				then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
			};
			for (const method of ["select", "eq", "in", "order", "limit", "insert", "update", "delete"]) query[method] = () => query;
			return query;
		},
	});
}

const { emitForAccount, userAuthStorage } = await import("../src/core/user-auth-context.ts");
const server = await import("../src/server/index.ts");
const { keyValue, providerKeyPresent } = await import("../src/server/keys.ts");
const { piEngineForSpec, piModels } = await import("../src/agent/models.ts");
const chatgpt = await import("../src/agent/chatgpt-bridge.ts");
const native = await import("../src/agent/subscription-bridge.ts");
const { publishWebSubscriptionPacket } = await import("../src/agent/subscription-runtime.ts");
const { getUserWebSubscriptionOwner, webSubscriptionRequest } = await import("../src/server/web-subscriptions.ts");
const { subscriptionBrowserResponse, subscriptionControlsResponse } = await import("../src/server/web-subscription-http.ts");
const { createPluginTransport } = await import("../src/server/plugin-transport.ts");
const { writeSettings } = await import("../src/store/settings.ts");
const { SETTINGS_FILE } = await import("../config.ts");

const as = <T>(userId: string, task: () => T, keys: Record<string, string> = {}) => userAuthStorage.run({ userId, keys, settings: { version: 1 } }, task);
const credentials = (id: string) => JSON.stringify({ activeId: id, registrations: [{ id, tokens: { accessToken: `fixture-${id}` } }] });
const body = (value: unknown, method = "PUT") => new Request("https://study.invalid/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });

test("the session list never falls back to the server's shared sessions", async () => {
	server.createChat("Another account's session");
	const { GET } = await import("../app/api/chats/route.ts");
	signedIn("user_a", { chats: { error: { message: "offline" } } });
	const failed = await GET();
	assert.equal(failed.status, 503);
	assert(!(await failed.text()).includes("Another account's session"));
	signedIn(null);
	const anonymous = await GET();
	assert.equal(anonymous.status, 401);
	assert(!(await anonymous.text()).includes("Another account's session"));
	signedIn("user_a", { chats: { data: [] } });
	assert.deepEqual(await (await GET()).json(), { chats: [] });
});

test("a request without an account never runs as the server's owner", async () => {
	const chat = server.createChat("Kept");
	const params = { params: Promise.resolve({ id: chat.id }) };
	const settings = await import("../app/api/settings/[section]/route.ts");
	const chatSettings = await import("../app/api/chats/[id]/settings/route.ts");
	const chatRoute = await import("../app/api/chats/[id]/route.ts");
	const models = await import("../app/api/models/route.ts");
	const imports = await import("../app/api/graph/import/route.ts");
	const side = await import("../app/api/chats/[id]/side-chats/route.ts");
	signedIn(null);
	const form = new FormData();
	form.append("files", new File(["fixture"], "notes.md"));
	const responses = {
		settings: await settings.PUT(body({}), { params: Promise.resolve({ section: "general" }) }),
		chatSettings: await chatSettings.PUT(body({}), params),
		read: await chatRoute.GET(new Request("https://study.invalid/api"), params),
		rename: await chatRoute.PUT(body({ title: "Changed" }), params),
		remove: await chatRoute.DELETE(new Request("https://study.invalid/api?mode=preserve-graph", { method: "DELETE" }), params),
		models: await models.GET(),
		import: await imports.POST(new Request("https://study.invalid/api", { method: "POST", body: form })),
		side: await side.POST(body({ threadId: "thread", text: "Why?" }, "POST"), params),
	};
	for (const [name, response] of Object.entries(responses)) assert.equal(response.status, 401, name);
	assert.equal(server.getChat(chat.id)?.title, "Kept");
	assert(!fs.existsSync(SETTINGS_FILE), "no shared settings file was written");
	assert.throws(() => writeSettings({ version: 1 }), /account/);
	assert.deepEqual(requests, []);
});

test("server keys are never used for shared accounts", async () => {
	for (const id of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) {
		assert.equal(keyValue(id), undefined, `${id} without an account`);
		assert.equal(as("user_a", () => keyValue(id)), undefined, `${id} with an account`);
	}
	assert.equal(providerKeyPresent("openai"), false);
	assert.equal(providerKeyPresent("xai-subscription"), false);
	assert.equal(as("user_a", () => providerKeyPresent("openai"), { OPENAI_API_KEY: "fixture-own" }), true);

	const model = piModels().getModels("openai")[0]!;
	const ask = async () => {
		const engine = piEngineForSpec({ provider: "openai", id: model.id }, false);
		const stream = await engine.streamFn(engine.model, { messages: [{ role: "user", content: "hi", timestamp: 0 }] } as never, {});
		return stream.result();
	};
	for (const run of [ask, () => as("user_a", ask)]) {
		const result = await run();
		assert.equal(result.stopReason, "error");
		assert.match(result.errorMessage ?? "", /API key/);
	}
	assert.deepEqual(requests, [], "no model request left the server");
});

test("a side question uses the asking account's settings and key", async () => {
	const { POST } = await import("../app/api/chats/[id]/side-chats/route.ts");
	const chat = server.createChat("Side");
	const model = piModels().getModels("openai")[0]!;
	server.stores.chatStore.saveSettings(chat.id, { model: { provider: "openai", id: model.id } });
	signedIn("user_a", { profiles: { data: { encrypted_keys: null, model_settings: {}, theme_settings: {} } } });
	const response = await POST(body({ threadId: "thread", text: "Why?" }, "POST"), { params: Promise.resolve({ id: chat.id }) });
	assert.equal(response.status, 503);
	assert.equal((await response.json()).code, "provider_key_missing");
	assert.deepEqual(requests, []);
});

test("each account sees only its own ChatGPT connection", async () => {
	const status = (id: string) => ({ available: true, pending: false, allowBackgroundUse: true, activeId: id, accounts: [{ id, email: `${id}@example.invalid`, connected: true, planEnabled: true }], error: null });
	const packet = (id: string, revision: number, invalidate?: string) => ({ channel: "lh:chatgpt", kind: "state", stamp: { epoch: 1, authorityRevision: 1, revision }, status: status(id), ...(invalidate ? { invalidate } : {}) });
	const publish = (userId: string, revision: number, invalidate?: string) => emitForAccount(userId, () => publishWebSubscriptionPacket("lh:chatgpt", packet(`gpt_${userId}`, revision, invalidate)));
	const keys = (userId: string) => ({ __chatgpt_credentials: credentials(`gpt_${userId}`) });
	as("user_a", () => chatgpt.chatGPTStatus());
	publish("user_a", 9);
	publish("user_b", 1);
	assert.equal(as("user_a", () => chatgpt.chatGPTStatus().activeId), "gpt_user_a");
	assert.equal(as("user_b", () => chatgpt.chatGPTStatus().activeId), "gpt_user_b", "a higher revision elsewhere must not hide this one");
	assert.equal(chatgpt.chatGPTStatus().activeId, null);

	const a = as("user_a", () => chatgpt.chatGPTAbortController(false)), b = as("user_b", () => chatgpt.chatGPTAbortController(false));
	const woken: (string | null)[] = [];
	const stop = chatgpt.onChatGPTChange((account) => { woken.push(account); });
	try {
		publish("user_b", 2, "all");
		assert.equal(b.controller.signal.aborted, true);
		assert.equal(a.controller.signal.aborted, false, "one account's disconnect must not stop another's answer");
		assert.deepEqual(woken, ["user_b"]);
	} finally { a.release(); b.release(); stop(); }

	// No connection owner exists yet for user_c: refuse, never borrow the server's.
	await assert.rejects(as("user_c", () => webSubscriptionRequest("lh:chatgpt", "status", {})));
	await assert.rejects(webSubscriptionRequest("lh:chatgpt", "status", {}));
	await as("user_c", () => chatgpt.refreshChatGPTModels([]), keys("user_c"));
	assert.equal(as("user_c", () => chatgpt.chatGPTStatus().activeId), null);
});

test("a connection change wakes only that account's waiting work, as that account", async () => {
	const accounts = ["user_a", "user_b"].map((userId) => ({ userId, keys: {} as Record<string, string>, settings: { version: 1 as const } }));
	const chats = accounts.map(() => server.createChat("Waiting"));
	const woken: { chatId: string; userId: string | undefined }[] = [];
	server.setTurnRunner(async (chatId) => { woken.push({ chatId, userId: userAuthStorage.getStore()?.userId }); return 200; });
	accounts.forEach((account, index) => {
		const chatId = chats[index]!.id;
		server.stores.chatStore.saveSettings(chatId, { model: { provider: "chatgpt", id: "gpt-6-sol" } });
		userAuthStorage.run(account, () => void server.deliverJobResult({ id: `steer_${index}`, role: "custom", customType: "probe-handoff", content: "ready", display: false, timestamp: 0, details: { chatId } } as never).catch(() => undefined));
	});
	// Both could run now; only one of them is told that something changed.
	for (const account of accounts) account.keys.__chatgpt_credentials = credentials(`gpt_${account.userId}`);
	const change = (userId: string, revision: number) => emitForAccount(userId, () => publishWebSubscriptionPacket("lh:chatgpt", { channel: "lh:chatgpt", kind: "state", stamp: { epoch: 1, authorityRevision: 1, revision }, status: { available: true, pending: false, allowBackgroundUse: true, activeId: null, accounts: [], error: null } }));
	change("user_a", 50);
	await new Promise((resolve) => setTimeout(resolve, 1500));
	assert.deepEqual(woken, [{ chatId: chats[0]!.id, userId: "user_a" }]);
	change("user_b", 50);
	await new Promise((resolve) => setTimeout(resolve, 1500));
	assert.deepEqual(woken.slice(1), [{ chatId: chats[1]!.id, userId: "user_b" }]);
});

test("server-wide Copilot and Grok sign-ins are not offered to accounts", async () => {
	signedIn("user_a", { profiles: { data: { encrypted_keys: null } } });
	const owner = getUserWebSubscriptionOwner("user_a", seam.__accountClient!());
	try {
		assert.deepEqual(await owner.native.status(), []);
		await as("user_a", () => native.refreshSubscriptionModels());
		assert.equal(as("user_a", () => native.nativeSubscriptionConnected("xai")), false);
		assert.deepEqual(as("user_a", () => native.nativeSubscriptionModels()), []);
		await assert.rejects(as("user_a", () => webSubscriptionRequest("lh:subscriptions", "snapshot", {})));
		const headers = { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin", "x-learnharness-subscriptions": "1", "content-type": "application/json" };
		const control = (command: unknown) => subscriptionControlsResponse(new Request("http://localhost:3000/api/subscriptions", { method: "POST", headers, body: JSON.stringify(command) }));
		assert.equal((await control({ providerId: "xai", op: "disconnect" })).status, 403);
		assert(fs.readFileSync(path.join(root, "xai-credentials.json"), "utf8").includes("fixture-operator-xai"));
		signedIn(null);
		const open = await subscriptionBrowserResponse(new Request("http://localhost:3000/api/subscriptions/browser?id=00000000-0000-4000-8000-000000000001", { headers }));
		assert.equal(open.status, 401);
	} finally { owner.close(); }
});

test("the plugin list leaves out the server's folder", async () => {
	const transport = createPluginTransport({ directory: root, getHost: async () => ({ list: () => [], conflicts: () => [] }) as never });
	assert(!(await (await transport.list()).text()).includes(root));
});
