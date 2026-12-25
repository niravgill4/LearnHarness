/**
 * The browser for demo checks on the hosted site.
 *
 * A Vercel function has no browser, and the pages to check are written by a
 * model, so they don't belong next to the server's secrets. Each demo build
 * gets its own Vercel Sandbox: a small virtual machine with no secrets in it,
 * which can reach the package registry while the browser is installed and
 * nothing at all once a page is loaded. It is deleted when the build ends.
 *
 * On Vercel the SDK signs in by itself. When the sandbox can't be had, for
 * example because the plan's monthly allowance is used up, the builder carries
 * on without a browser.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DemoRunResult, RunDemoOptions } from "./demo-page.ts";

/** Pinned: the Chromium build has to fit the puppeteer version. */
export const SANDBOX_PACKAGES = ["@sparticuz/chromium@158.0.1", "puppeteer-core@25.8.0", "dejavu-fonts-ttf@2.37.3"];

const DIR = "/vercel/sandbox/demo";
/** The sandbox removes itself after this long, even if the function is killed first. */
const SANDBOX_LIFETIME_MS = 6 * 60_000;
const SETUP_TIMEOUT_MS = 90_000;
/** One check of one page. A page that loops forever ends here. */
const CHECK_TIMEOUT_MS = 60_000;

/** The parts of the SDK's Sandbox that are used, so tests can stand in for it. */
export interface SandboxLike {
	writeFiles(files: { path: string; content: Buffer }[], opts?: { signal?: AbortSignal }): Promise<unknown>;
	runCommand(params: { cmd: string; args: string[]; cwd: string; env?: Record<string, string>; timeoutMs: number; signal?: AbortSignal }): Promise<{ exitCode: number; stderr(): Promise<string> }>;
	update(params: { networkPolicy: "deny-all" }, opts?: { signal?: AbortSignal }): Promise<unknown>;
	readFileToBuffer(file: { path: string }, opts?: { signal?: AbortSignal }): Promise<Buffer | null>;
	delete(): Promise<unknown>;
}

export type CreateSandbox = (signal?: AbortSignal) => Promise<SandboxLike>;

const createVercelSandbox: CreateSandbox = async (signal) => {
	const { Sandbox } = await import("@vercel/sandbox");
	return Sandbox.create({
		image: "vercel/sandbox/node:24",
		tags: { purpose: "demo-check" },
		resources: { vcpus: 2 },
		timeout: SANDBOX_LIFETIME_MS,
		persistent: false,
		networkPolicy: { allow: ["registry.npmjs.org"] },
		signal,
	});
};

export interface SandboxBrowser {
	runDemo(html: string, opts?: RunDemoOptions): Promise<DemoRunResult>;
	screenshotDemo(html: string): Promise<Buffer[]>;
	close(): Promise<void>;
}

const source = (name: string) => readFileSync(join(/* turbopackIgnore: true */ process.cwd(), "src", "agent", "subagents", name));

export async function openSandboxBrowser(signal?: AbortSignal, create: CreateSandbox = createVercelSandbox): Promise<SandboxBrowser> {
	const sandbox = await create(signal);
	const close = async () => { await sandbox.delete().catch((error) => console.error("[demo sandbox] could not be deleted:", error)); };
	try {
		await sandbox.writeFiles([
			{ path: `${DIR}/demo-page.ts`, content: source("demo-page.ts") },
			{ path: `${DIR}/runner.mjs`, content: source("demo-sandbox-runner.mjs") },
			{ path: `${DIR}/package.json`, content: Buffer.from('{"type":"module"}') },
		], { signal });
		const install = await sandbox.runCommand({ cmd: "npm", args: ["install", "--no-audit", "--no-fund", "--ignore-scripts", ...SANDBOX_PACKAGES], cwd: DIR, timeoutMs: SETUP_TIMEOUT_MS, signal });
		if (install.exitCode !== 0) throw new Error(`The browser could not be installed: ${(await install.stderr()).slice(-500)}`);
		// Nothing a demo page does may leave the machine.
		await sandbox.update({ networkPolicy: "deny-all" }, { signal });
	} catch (error) {
		await close();
		throw error;
	}

	/** The machine has one place for a job and its result, so checks take turns. */
	let turn: Promise<unknown> = Promise.resolve();
	const check = <T>(job: object): Promise<{ result: T } | { failed: string }> => {
		const run = async () => {
			await sandbox.writeFiles([{ path: `${DIR}/job.json`, content: Buffer.from(JSON.stringify(job)) }, { path: `${DIR}/result.json`, content: Buffer.alloc(0) }], { signal });
			// The variable makes @sparticuz/chromium unpack the system libraries it needs on this Linux.
			const done = await sandbox.runCommand({ cmd: "node", args: ["runner.mjs", "job.json", "result.json"], cwd: DIR, env: { AWS_LAMBDA_JS_RUNTIME: "nodejs24.x" }, timeoutMs: CHECK_TIMEOUT_MS, signal });
			const written = done.exitCode === 0 ? await sandbox.readFileToBuffer({ path: `${DIR}/result.json` }, { signal }) : null;
			if (written?.length) return { result: JSON.parse(written.toString("utf8")) as T };
			return { failed: (await done.stderr()).slice(-500) || `it ended with code ${done.exitCode}` };
		};
		const next = turn.then(run, run);
		turn = next.catch(() => {});
		return next;
	};

	// A browser that can't start must show up now, not as a fault in the first page.
	try {
		const first = await check<DemoRunResult>({ kind: "run", html: "<p>ready</p>", options: { settleMs: 0 } });
		if ("failed" in first) throw new Error(`The browser could not start: ${first.failed}`);
	} catch (error) {
		await close();
		throw error;
	}

	return {
		async runDemo(html, options = {}) {
			const done = await check<DemoRunResult>({ kind: "run", html, options });
			if ("result" in done) return done.result;
			// Usually the page itself: a loop that never ends, or one that eats the memory.
			return { consoleErrors: [], pageErrors: [`The page did not finish in the test browser. Look for a loop that never ends. (${done.failed})`], failedRequests: [], ok: false };
		},
		async screenshotDemo(html) {
			const done = await check<string[]>({ kind: "pictures", html });
			if ("failed" in done) throw new Error(`No pictures: ${done.failed}`);
			return done.result.map((png) => Buffer.from(png, "base64"));
		},
		close,
	};
}
