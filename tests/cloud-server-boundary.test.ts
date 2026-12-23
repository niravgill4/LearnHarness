import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";

// Synthetic server: a fake operator secret in the environment and on disk.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cloud-boundary-"));
const SECRET = "SYNTHETIC_OPERATOR_SECRET";
const notes = path.join(root, "notes.md");
fs.writeFileSync(notes, SECRET);
const bin = path.join(root, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "claude"), "#!/bin/sh\n", { mode: 0o755 });
fs.writeFileSync(path.join(bin, "claude.exe"), "");
const CLOUD = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "VERCEL"];
const prior = Object.fromEntries([...CLOUD, "LH_DATA_DIR", "LH_AUTH_FILE", "PATH", "SUPABASE_SERVICE_ROLE_KEY"].map((k) => [k, process.env[k]]));
Object.assign(process.env, {
	LH_DATA_DIR: path.join(root, "data"), LH_AUTH_FILE: path.join(root, "auth.json"),
	PATH: `${bin}${path.delimiter}${process.env.PATH}`, SUPABASE_SERVICE_ROLE_KEY: SECRET,
});
const local = () => { for (const key of CLOUD) delete process.env[key]; };
const cloud = () => { process.env.NEXT_PUBLIC_SUPABASE_URL = "https://synthetic.invalid"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "synthetic"; };
local();

const { cloudMode } = await import("../src/core/cloud-mode.ts");
const { readTool } = await import("../src/agent/tools/read.ts");
const { lsTool } = await import("../src/agent/tools/ls.ts");
const { findTool } = await import("../src/agent/tools/find.ts");
const { grepTool } = await import("../src/agent/tools/grep.ts");
const { loadLearnerImage } = await import("../src/agent/tools/learner-image.ts");
const { jobTools } = await import("../src/agent/tools/jobs.ts");
const { practiceTools } = await import("../src/agent/tools/practice.ts");
const { createProberTools, createTeacherTools } = await import("../src/agent/tools.ts");
const { composeInstructions } = await import("../src/agent/teacher-agent.ts");
const { getClaudeBinary } = await import("../src/agent/claude-code/binary.ts");

beforeEach(local);
afterEach(local);
after(() => {
	for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	fs.rmSync(root, { recursive: true, force: true });
});

const PATH_TOOLS = ["read", "ls", "find", "grep", "show_image", "pdf"];
const jobStore = { findJobByToolCallId: () => null, createJob: () => assert.fail("no job may be created") } as any;
const chatStore = { getChat: () => null, saveImageSnapshot() {} } as any;
const context = { chatId: "chat_synthetic", chatStore, jobStore, spawn: () => assert.fail("no job may start") } as any;
const registries = () => ({
	prober: Object.keys(createProberTools(context)),
	teacher: Object.keys(createTeacherTools(context)),
	practice: Object.keys(practiceTools({ ...context, jobs: context }, { problemActive: false } as any)),
});

test("cloud mode follows the account configuration, and any Vercel deployment is shared", () => {
	assert.equal(cloudMode(), false);
	process.env.NEXT_PUBLIC_SUPABASE_URL = "https://synthetic.invalid";
	assert.equal(cloudMode(), false, "incomplete local configuration is still local mode");
	cloud();
	assert.equal(cloudMode(), true);
	local();
	process.env.VERCEL = "1";
	assert.equal(cloudMode(), true);
});

test("file tools refuse every path in cloud mode without returning content", async () => {
	const run = async (tool: any, input: unknown) => JSON.stringify(await tool.execute("call", input));
	assert.match(await run(readTool, { path: notes }), new RegExp(SECRET), "local mode still reads learner files");
	cloud();
	const calls: [any, unknown][] = [
		[readTool, { path: notes }], [readTool, { path: "/proc/self/environ" }], [readTool, { path: path.join(root, "missing") }],
		[lsTool, {}], [lsTool, { path: root }], [findTool, { pattern: "*", path: root }], [grepTool, { pattern: "SYNTHETIC", path: root }],
	];
	for (const [tool, input] of calls) {
		await assert.rejects(run(tool, input), (error: Error) => /cloud mode/.test(error.message) && !error.message.includes(SECRET));
	}
	await assert.rejects(loadLearnerImage(notes), /cloud mode/);
});

test("PDF and image jobs are refused before a job exists", async () => {
	cloud();
	const jobs = jobTools(context);
	await assert.rejects(async () => jobs.pdf!.execute("call", { path: notes, question: "q" }), /cloud mode/);
	await assert.rejects(async () => jobs.visual!.execute("call", { brief: "b", image: notes }), /cloud mode/);
});

test("agents are offered path tools locally and never in cloud mode", () => {
	const before = registries();
	for (const name of ["read", "ls", "find", "grep", "pdf"]) for (const tools of Object.values(before)) assert(tools.includes(name), name);
	assert(before.teacher.includes("show_image"));
	cloud();
	for (const [kind, tools] of Object.entries(registries())) {
		assert.deepEqual(tools, before[kind as keyof typeof before].filter((name) => !PATH_TOOLS.includes(name)));
	}
});

test("instructions gain the cloud file note only in cloud mode", () => {
	for (const kind of ["prober", "teacher", "practice"] as const) {
		const before = composeInstructions(kind);
		assert.doesNotMatch(before, /runs in the cloud/);
		cloud();
		assert.match(composeInstructions(kind), /runs in the cloud/);
		local();
		assert.equal(composeInstructions(kind), before);
	}
});

test("the server's Claude Code CLI is never found in cloud mode", () => {
	assert(getClaudeBinary());
	cloud();
	assert.equal(getClaudeBinary(), null);
});

test("Coding questions cannot be switched on or called in cloud mode", async () => {
	cloud();
	const { getPluginHost } = await import("../src/server/plugins.ts");
	const host = await getPluginHost();
	await host.setEnabled("coding-questions", true);
	const info = host.list().find((plugin) => plugin.id === "coding-questions")!;
	assert.equal(info.status, "error");
	assert.match(info.error!, /not available in cloud mode/);
	await assert.rejects(host.call("coding-questions", "run", {}), /disabled or unavailable/);
	await host.dispose?.();
});
