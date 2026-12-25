/** The hosted site's demo browser, with stand-ins for the Vercel Sandbox and the model. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseStep } from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import { runDemoBuilder } from "../src/agent/subagents/demo-builder.ts";
import { realHeadless, type HeadlessApi, type HeadlessSession } from "../src/agent/subagents/headless.ts";
import { openSandboxBrowser, type SandboxLike } from "../src/agent/subagents/sandbox-browser.ts";

const OK = { consoleErrors: [], pageErrors: [], failedRequests: [], ok: true };

function fakeSandbox(answer: (job: { kind: string; html: string }) => unknown = () => OK, fail: { install?: boolean } = {}) {
	const log: string[] = [];
	const files = new Map<string, Buffer>();
	const sandbox: SandboxLike = {
		writeFiles: async (written) => { for (const f of written) files.set(f.path.split("/").at(-1)!, f.content); },
		runCommand: async ({ cmd }) => {
			if (cmd === "npm") { log.push("install"); return { exitCode: fail.install ? 1 : 0, stderr: async () => "registry is down" }; }
			const job = JSON.parse(files.get("job.json")!.toString("utf8"));
			log.push(`${job.kind} ${job.html}`);
			const result = answer(job);
			if (result === undefined) return { exitCode: 137, stderr: async () => "" };
			files.set("result.json", Buffer.from(JSON.stringify(result)));
			return { exitCode: 0, stderr: async () => "" };
		},
		update: async ({ networkPolicy }) => { log.push(networkPolicy); },
		readFileToBuffer: async () => files.get("result.json") ?? null,
		delete: async () => { log.push("delete"); },
	};
	return { log, files, create: async () => sandbox };
}

describe("the sandbox browser", () => {
	it("cuts the network before any page is loaded", async () => {
		const fake = fakeSandbox();
		const browser = await openSandboxBrowser(undefined, fake.create);
		assert.deepEqual(await browser.runDemo("<p>one</p>"), OK);
		await browser.close();
		assert.deepEqual(fake.log, ["install", "deny-all", "run <p>ready</p>", "run <p>one</p>", "delete"]);
		assert.ok(fake.files.get("demo-page.ts")!.includes("runDemoOnPage"));
		assert.ok(fake.files.get("runner.mjs")!.includes("./demo-page.ts"));
	});
	it("removes the sandbox when the browser can't be set up", async () => {
		const broken = fakeSandbox(undefined, { install: true });
		await assert.rejects(openSandboxBrowser(undefined, broken.create), /registry is down/);
		assert.deepEqual(broken.log, ["install", "delete"]);
		const dead = fakeSandbox(() => undefined);
		await assert.rejects(openSandboxBrowser(undefined, dead.create), /could not start/);
		assert.equal(dead.log.at(-1), "delete");
	});
	it("reports a page that never finishes as a fault of the page", async () => {
		const browser = await openSandboxBrowser(undefined, fakeSandbox((job) => job.html === "loop" ? undefined : job.kind === "run" ? OK : [Buffer.from("png").toString("base64")]).create);
		const stuck = await browser.runDemo("loop");
		assert.equal(stuck.ok, false);
		assert.match(stuck.pageErrors[0]!, /never ends/);
		// The next check doesn't pick up an old result.
		assert.deepEqual(await browser.runDemo("fine"), OK);
		assert.deepEqual(await browser.screenshotDemo("fine"), [Buffer.from("png")]);
		await assert.rejects(browser.screenshotDemo("loop"), /No pictures/);
	});
	it("runs its page code under plain Node, as the sandbox does", () => {
		const run = spawnSync(process.execPath, ["-e", "import('./src/agent/subagents/demo-page.ts').then((m) => console.log(typeof m.runDemoOnPage))"], { encoding: "utf8" });
		assert.equal(run.stdout.trim(), "function", run.stderr);
	});
	it("is used only on the hosted site", () => {
		const before = process.env.VERCEL;
		try {
			delete process.env.VERCEL;
			assert.equal(realHeadless.open, undefined);
			process.env.VERCEL = "1";
			assert.equal(typeof realHeadless.open, "function");
			assert.equal(realHeadless.unavailableReason(), null);
		} finally {
			if (before === undefined) delete process.env.VERCEL; else process.env.VERCEL = before;
		}
	});
});

describe("building a demo with a browser that has to be started", () => {
	const PAGE = "<!doctype html><html><body><p>works</p></body></html>";
	const SIM = "sim({ controls: { a: { min: 1, max: 3 } }, draw(c) { c.dot([c.p.a, 1]); }, readouts: { Twice: (c) => c.p.a * 2 }, tests: [{ set: { a: 2 }, expect: { Twice: 2 * 2 } }] });";
	const brief = { title: "Doubling", brief: "Show that doubling doubles." };
	const tool = (toolName: string, args: Record<string, unknown>) => fauxAssistantMessage([fauxToolCall(toolName, args as never, { id: "1" })], { stopReason: "toolUse" });
	function engine(steps: FauxResponseStep[]): PiEngine {
		const faux = createFauxCore({ tokenSize: { min: 64, max: 64 }, provider: "claude-code" });
		faux.setResponses(steps);
		return { model: { ...faux.getModel(), input: ["text", "image"] }, streamFn: faux.streamSimple } as PiEngine;
	}
	const base: HeadlessApi = { available: () => true, unavailableReason: () => null, runDemo: async () => { throw new Error("not opened"); }, renderSvg: async () => { throw new Error("no"); }, renderPdfPages: async () => [] };
	const host = (session: Partial<HeadlessSession>, log: string[]): HeadlessApi => ({
		...base,
		open: async () => ({ ...base, runDemo: async () => OK, timeLeftMs: () => 200_000, close: async () => { log.push("closed"); }, ...session }),
	});

	it("checks the page in the session and closes it", async () => {
		const log: string[] = [];
		const result = await runDemoBuilder(brief, { headless: host({}, log), engine: engine([tool("write_demo", { html: PAGE }), fauxAssistantMessage("Done.")]) });
		assert.equal(result.html, PAGE);
		assert.deepEqual(log, ["closed"]);
	});
	it("skips the look when the build is nearly out of time", async () => {
		const log: string[] = [];
		const screenshotDemo = async () => { log.push("looked"); return []; };
		await runDemoBuilder(brief, { headless: host({ screenshotDemo }, log), engine: engine([tool("write_demo", { html: PAGE }), fauxAssistantMessage("Done.")]) });
		assert.deepEqual(log.splice(0), ["looked", "closed"]);
		await runDemoBuilder(brief, { headless: host({ screenshotDemo, timeLeftMs: () => 10_000 }, log), engine: engine([tool("write_demo", { html: PAGE }), fauxAssistantMessage("Done.")]) });
		assert.deepEqual(log, ["closed"]);
	});
	it("still builds a simulation when no browser can be had", async (t) => {
		t.mock.method(console, "error", () => {});
		const none: HeadlessApi = { ...base, open: async () => { throw new Error("sandbox allowance used up"); } };
		const result = await runDemoBuilder(brief, { headless: none, engine: engine([tool("write_sim", { code: SIM }), fauxAssistantMessage("Done.")]) });
		assert.match(result.html, /sim\(\{/);
	});
});
