import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, test } from "node:test";
import { NextRequest } from "next/server";
import { CLOUD_PLUGINS, CLOUD_ROUTES, cloudRouteAccess } from "../src/core/cloud-routes.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cloud-routes-"));
const KEYS = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "VERCEL", "LH_DATA_DIR", "LH_DESKTOP_SERVER", "LH_DESKTOP_API_SECRET"];
const prior = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
for (const key of KEYS) delete process.env[key];
process.env.LH_DATA_DIR = root;
const local = () => { for (const key of KEYS.slice(0, 3)) delete process.env[key]; };
// VERCEL alone selects cloud mode without needing an account service.
const cloud = () => { process.env.VERCEL = "1"; };

const { proxy } = await import("../proxy.ts");
const { themeStore } = await import("../src/store/themes.ts");
const { promptOverrides } = await import("../src/store/prompt-overrides.ts");
const { createPluginHost } = await import("../src/server/plugin-host.ts");
const { pluginCallRefusal } = await import("../lib/supabase/plugin-access.ts");
const { BUILTIN_THEMES } = await import("../src/core/index.ts");

afterEach(local);
after(() => {
	for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	fs.rmSync(root, { recursive: true, force: true });
});

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const api = path.resolve("app/api");
const routeFiles = fs.readdirSync(api, { recursive: true, encoding: "utf8" }).filter((file) => path.basename(file) === "route.ts");
const exported = (file: string) => {
	const source = fs.readFileSync(path.join(api, file), "utf8");
	return METHODS.filter((method) => new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+${method}\\b`).test(source));
};

test("every API route and method declares its cloud access", () => {
	const actual = Object.fromEntries(routeFiles.map((file) => [`/api/${path.dirname(file).split(path.sep).join("/")}`, exported(file).sort()]));
	const declared = Object.fromEntries(Object.entries(CLOUD_ROUTES).map(([route, methods]) => [route, Object.keys(methods).sort()]));
	assert.deepEqual(declared, actual, "add new routes and methods to src/core/cloud-routes.ts");
});

test("lookup follows route precedence and rejects anything undeclared", () => {
	assert.equal(cloudRouteAccess("PUT", "/api/settings/agent"), "account");
	assert.equal(cloudRouteAccess("GET", "/api/settings/prompts"), "unavailable");
	assert.equal(cloudRouteAccess("PUT", "/api/settings/prompts/teacher/a.md"), "unavailable");
	assert.equal(cloudRouteAccess("POST", "/api/%74hemes/"), "unavailable");
	assert.equal(cloudRouteAccess("HEAD", "/api/graph/costs"), "unavailable");
	assert.equal(cloudRouteAccess("PUT", "/api/settings/prompts"), undefined);
	for (const route of ["/api", "/api/new-route", "/api/chats//markdown", "/api/%E0%A4%A"]) assert.equal(cloudRouteAccess("GET", route), undefined, route);
});

test("the proxy refuses unavailable and undeclared routes in cloud mode only", async () => {
	const call = (method: string, route: string) => proxy(new NextRequest(`http://localhost:3000${route}`, { method }));
	for (const [route, methods] of Object.entries(CLOUD_ROUTES)) {
		const url = route.replace(/\[[^\]]+\]/g, "example");
		for (const [method, access] of Object.entries(methods)) {
			cloud();
			const response = await call(method, url);
			assert.equal(response.status, access === "unavailable" ? 403 : access === "account" ? 503 : 200, `${method} ${route}`);
			if (access === "unavailable") assert.match((await response.json()).error, /cloud mode/);
			local();
			assert.equal((await call(method, url)).status, 200, `${method} ${route} locally`);
		}
	}
	cloud();
	assert.equal((await call("GET", "/api/new-route")).status, 403);
	assert.equal((await call("GET", "/login")).status, 200);
	// With accounts set up, the same routes ask a signed-out caller to sign in.
	process.env.NEXT_PUBLIC_SUPABASE_URL = "https://auth-fixture.example";
	process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_fixture";
	assert.equal((await call("GET", "/api/stt/token")).status, 401);
	assert.equal((await call("GET", "/api/graph/costs")).status, 403);
});

test("themes and prompts saved on the server are neither read nor written in cloud mode", () => {
	const theme = { name: "Mine", mode: BUILTIN_THEMES[0]!.mode, colors: BUILTIN_THEMES[0]!.colors };
	const segment = "teacher/40-jobs.md";
	themeStore.writeTheme("mine", theme);
	promptOverrides.writeOverride(segment, "Custom text");
	assert.equal(themeStore.readTheme("mine")?.name, "Mine");
	assert.equal(promptOverrides.readOverride(segment), "Custom text");
	cloud();
	assert.deepEqual(themeStore.listThemes(), []);
	assert.equal(themeStore.readTheme("mine"), null);
	assert.deepEqual(promptOverrides.listOverrides(), []);
	assert.equal(promptOverrides.readOverride(segment), null);
	for (const write of [() => themeStore.writeTheme("other", theme), () => themeStore.deleteTheme("mine"), () => promptOverrides.writeOverride(segment, "x"), () => promptOverrides.deleteOverride(segment)]) {
		assert.throws(write, /cloud mode/);
	}
	local();
	assert.equal(themeStore.readTheme("mine")?.name, "Mine");
	assert.equal(promptOverrides.readOverride(segment), "Custom text");
});

test("a shared server runs only the listed plugins and operations, whatever was saved", async () => {
	const directory = path.join(root, "plugins"), core = path.join(root, "app", "core-plugins");
	const write = (base: string, id: string) => {
		fs.mkdirSync(base, { recursive: true });
		fs.writeFileSync(path.join(base, "manifest.json"), JSON.stringify({ apiVersion: 1, id, name: id, version: "1.0.0", minAppVersion: "0.3.0", backend: "backend.cjs", main: "main.js" }));
		fs.writeFileSync(path.join(base, "backend.cjs"), "exports.activate = ctx => { for (const name of ['get-settings', 'get-session-poses', 'set-ink-color']) ctx.handle(name, () => name); };");
		fs.writeFileSync(path.join(base, "main.js"), "export function activate() {}");
	};
	const ids = ["drawing-pad", "rich-code-blocks", "coding-questions", "flashcards"];
	for (const id of ids) write(path.join(core, id), id);
	write(path.join(directory, "community", "dist"), "community");
	fs.writeFileSync(path.join(root, "plugins-state.json"), JSON.stringify({ version: 1, enabled: { "coding-questions": true, community: true, "drawing-pad": false } }));
	const host = createPluginHost({
		directory, core: { directory: core, dataDirectory: path.join(root, "core-plugin-data"), ids }, appVersion: "0.4.1", fixed: CLOUD_PLUGINS,
		createServices: () => ({ agents: { dispose: async () => {} }, workers: { dispose: async () => {} } }) as any,
	});
	await host.initialize();
	assert.deepEqual(host.list().map(({ id, status }) => [id, status]), [["drawing-pad", "active"], ["rich-code-blocks", "active"]]);
	assert.equal(await host.call("drawing-pad", "get-settings"), "get-settings");
	await assert.rejects(host.call("drawing-pad", "set-ink-color"), /cloud mode/);
	await assert.rejects(host.call("coding-questions", "get-settings"));
	await assert.rejects(host.setEnabled("drawing-pad", false), /cloud mode/);
	await assert.rejects(host.setEnabled("coding-questions", true), /cloud mode/);
	await assert.rejects(host.refresh(), /cloud mode/);
	await host.dispose();
});

test("one account cannot name another account's session in a plugin call", async () => {
	const chats = [{ id: "chat_a", user_id: "user_a" }, { id: "chat_b", user_id: "user_b" }];
	const client = (userId: string | null) => ({
		auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
		from: () => {
			const filters: [string, string][] = [];
			const query = {
				select: () => query,
				eq: (column: string, value: string) => { filters.push([column, value]); return query; },
				maybeSingle: async () => ({ data: chats.find((row) => filters.every(([column, value]) => (row as Record<string, string>)[column] === value)) ?? null, error: null }),
			};
			return query;
		},
	}) as any;
	const status = async (user: string | null, input: unknown) => (await pluginCallRefusal(client(user), { operation: "get-session-poses", input }))?.status;
	assert.equal(await status("user_a", { sessionId: "chat_a" }), undefined);
	assert.equal(await status("user_a", { sessionId: "chat_b" }), 404);
	assert.equal(await status("user_b", { sessionId: "chat_a" }), 404);
	assert.equal(await status("user_a", { sessionId: ["chat_b"] }), 400);
	assert.equal(await status("user_a", undefined), undefined);
	assert.equal(await status(null, undefined), 401);
});
