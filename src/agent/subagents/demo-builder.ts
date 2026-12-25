import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ImageContent, Usage } from "@earendil-works/pi-ai";
import { serverExecute } from "../tool-execute.ts";
import type { PiEngine } from "../models.ts";
import { runSubagent, subagentEngine } from "./pi-run.ts";
import type { DemoResult } from "../../core/contracts.ts";
import { buildDemoSrcDoc, simDocument } from "../../core/demo-document.ts";
import type { SimReport } from "../../sim-kit/check.ts";
import { getHeadless, type DemoRunResult, type HeadlessApi, type HeadlessSession } from "./headless.ts";
import { healToolRecord } from "../tools/heal.ts";
import { proveSim, resizePhoto } from "../../../lib/isolated-parse.ts";
import { cleanHtml, cleanSimCode, draftFromText, shareConstants, type Draft } from "./demo-draft.ts";
import { SIM_GUIDE } from "./sim-guide.ts";

/**
 * The demo-builder sub-agent: from a brief it makes one interactive demo and
 * proves that it works before it reaches the lesson.
 *
 * Any model has to be able to do this, so there are two ways to build and two
 * ways to talk. Which way of building comes first depends on the model, see
 * writesGoodPages.
 *
 *   - A SIMULATION is a short script for the engine in src/sim-kit. The engine
 *     owns the page, so the model writes only the subject. It is proved in a
 *     script sandbox that needs no browser.
 *   - A FREE PAGE is a complete HTML document, for what the engine can't show.
 *     It is proved in a browser, so it is offered only where there is one.
 *   - Models that call tools use the tools below. Models that can't, or that
 *     fail with them, are asked for the script as plain text instead.
 *
 * A model that can see is then shown pictures of its demo in the learner's
 * frame and may fix what looks wrong, see lookAndFix.
 *
 * The last version that passed is what the learner gets, so a later edit that
 * breaks something can't lose it. When nothing passed, the result is
 * { html: "", notes: "FAILED: ..." } and the job wrapper marks an error.
 */

export interface DemoBuilderInput {
	title: string;
	brief: string;
}

export interface DemoBuilderOptions {
	/** Selected Interactive Simulations sessions require a true behavioral assertion. */
	requireBehaviorProbe?: boolean;
	/** Test seam: scripted engine; production uses the demoBuilder role. */
	engine?: PiEngine;
	headless?: HeadlessApi;
	/** Max agent steps while the model uses tools. Default 16. */
	maxSteps?: number;
	/** Max plain-text attempts after that, or instead of it. Default 5. */
	maxTextRounds?: number;
	/** Live activity-line callback (updates the job record). */
	onActivity?: (line: string) => void;
	/** Kills the run mid-model-call (2026-09 real-kill abort semantics). */
	abortSignal?: AbortSignal;
	/** Money channel: one call per agent step, folded into JobRecord.usage. */
	onUsage?: (usage: Usage) => void;
	/** Debug: raw provider-event recording key (LH_PROVIDER_EVENTS=1). */
	chatId?: string;
}

const ROLE = `You build one interactive demo for a lesson. You get a brief and nothing else about the lesson.
The learner operates the demo alone, so every control named in the brief must exist and do its job.`;

const PAGE_RULES = `FREE PAGES (write_demo):
- One complete HTML document, vanilla JS, light background, 44px touch targets, labels on every control,
  current values beside sliders. It must fit a phone 390px wide. Use requestAnimationFrame, give animations
  pause and reset, and respect prefers-reduced-motion.
- Keep words off the drawing: sentences and numbers go beside it as text, and labels in it are one to four words
  that touch neither the shapes nor each other.
  Each label sits closer to the thing it names than to anything else.
- Put the controls right under the picture they change, so both fit on one laptop screen. Numbers, extra pictures
  and explanations come after the controls.
- It runs in a sandboxed frame. Avoid CDN imports: if one fails to load, the demo fails.
- Show results in <output> elements. After a change you may call
  window.cognera?.reportObservation({ parameters: { "Speed": speed }, result: "Range: " + range + " m" }).
  Never send messages yourself: sharing with the tutor is the learner's choice.
- Pass a probe: a JS expression that changes a control and is true only if the result is a value you worked out from
  the brief. A page without errors can still teach the wrong thing.`;

const PAGE_FIRST = `HOW TO WORK
1. Call write_demo with the whole page and a probe. It is opened in a browser at once and every control is operated.
2. If it reports problems, fix them with edit_demo (small changes) or write_demo (the whole page again).
3. When it says PASSED, you are done. Finish with one or two sentences for the teacher: what it shows and
   what to try. Never paste the code in your reply.`;

const PAGE_LAST = `Use write_demo only when the engine cannot show it, such as a text puzzle, a map or a sorting task. A brief that asks
for HTML, a canvas or a certain style is not a reason: the engine already gives the learner a page.`;

const SIM_FORMAT = `The brief may ask for a file format, libraries, fonts, colors or a page layout. Ignore those parts: the engine decides them.
Build what the learner sees, changes and finds out.`;

const TOOL_RULES = `HOW TO WORK
1. Call write_sim with the script. It is checked at once: every control is moved to its limits, the run is
   played, the drawing is inspected and your tests are run. A script without a test does not pass.
2. If it reports problems, fix them with edit_demo (small changes) or write_sim (the whole script again).
3. When it says PASSED, you are done. Finish with one or two sentences for the teacher: what it shows and
   what to try. Never paste the code in your reply.`;

const TEXT_RULES = `HOW TO ANSWER
Reply with the complete script in one \`\`\`js code block that contains one sim({...}) call. No other code, no HTML.`;

const LOOK_RULES = `YOU ARE LOOKING AT YOUR FINISHED DEMO
It passed the automatic checks, but those can't judge what it looks like. The first picture shows it in the learner's
frame as it opens. The second shows it after the controls were moved and it was started. Look for what would confuse
the learner:
- words on top of other words, lines or shapes, or words cut off at an edge
- something that can't be seen, such as white on white
- a label beside the wrong thing, or labels swapped, such as "higher" and "lower" at the wrong ends of an axis
- a drawing that is tiny in its space, or pushed out of view
- words or numbers that contradict what is drawn
If you see none of these, answer "Looks clear." and change nothing.
Fix only what you see is wrong. Don't redesign it, and don't change what it teaches.`;

const LOOK_WITH_TOOLS = `To fix something, use edit_demo, or send the whole version again. It is checked again at once.`;
const LOOK_AS_TEXT = `To fix something, reply with the complete corrected version in one code block.`;

/** How often a demo is shown to its author: once, and once more to see a fix. */
const MAX_LOOKS = 2;
/** A look that takes longer than this is dropped, and the demo goes out as it is. */
const LOOK_TIMEOUT_MS = 4 * 60_000;
/** With less time than this, a look isn't started. */
const MIN_LOOK_MS = 30_000;

interface PassedDemo {
	html: string;
	report?: SimReport;
	/** What the author wrote, and the test it passed with, so it can be changed again. */
	draft: Draft;
	probe?: string;
}

interface BuilderState {
	draft: Draft | null;
	/** What the last check of `draft` found. Empty means it passed. */
	problems: string | null;
	/** The newest version that passed every check. */
	passed: PassedDemo | null;
	/** The author is changing a demo that already passed, so its test still applies. */
	looking?: boolean;
	/** How many times in a row the last mistake came back. */
	repeats: number;
	behaviorProbe?: string;
	/** The page's own test last returned false. The next version has to face it too. */
	probeSaidNo?: boolean;
	/** Free pages need a browser. Null when there is one. */
	noBrowser: string | null;
	attempts: number;
	/** A simulation failed its checks, so a free page must assert its result too. */
	refused: boolean;
}

const PROBE_NEEDED = "Behavioral probe did not return true. Fix the simulation or assertion and rerun.";
const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Models that write a whole page better than the engine draws one. In trials
 * (docs/simulations.md) current Claude models delivered working, good-looking
 * pages every time, while small open models delivered broken ones. The large
 * models of the other two big providers were not tried; they built free pages
 * before the engine existed, so they keep doing that. Every other model starts
 * with the engine, and so does every model where no browser can test a page.
 */
export function writesGoodPages(model: { id: string; provider?: string } | undefined): boolean {
	const id = model?.id.toLowerCase() ?? "";
	if (model?.provider === "claude-code") return true;
	if (/[-/](?:mini|nano|lite|small|oss)\b|\d+b\b/.test(id)) return false;
	return /(?:^|\/)(?:claude-(?!3|2|instant)|gpt-[5-9]|gemini-(?:2\.5|[3-9]))/.test(id);
}

/** Two reports are the same mistake when only their numbers differ. */
const gist = (problems: string) => problems.split("\n")[0]!.replace(/\(line \d+:[\s\S]*$/, "").replace(/-?\d[\d.,e-]*/g, "#");

/** Check the current draft and remember the outcome. Returns what the model should read. */
async function prove(state: BuilderState, headless: HeadlessApi, title: string, strict: boolean, probe?: string, onActivity?: (line: string) => void, signal?: AbortSignal): Promise<string> {
	const draft = state.draft!;
	state.attempts++;
	const settle = (problems: string | null, reply: string): string => {
		state.repeats = problems !== null && state.problems !== null && gist(problems) === gist(state.problems) ? state.repeats + 1 : 0;
		state.problems = problems;
		onActivity?.(problems === null ? "checked: works" : `checked: fixing ${problems.split("\n")[0]!.slice(0, 90)}`);
		return reply;
	};
	if (draft.kind === "sim") {
		// Every simulation needs a worked value: a script that only runs may still teach the wrong thing.
		let code = draft.code;
		let report = await proveSim(code, signal);
		for (let i = 0; i < 3 && !report.ok; i++) {
			const next = shareConstants(code, report.problems);
			if (!next) break;
			code = next; state.draft = { kind: "sim", code };
			report = await proveSim(code, signal);
		}
		if (!report.ok) { state.refused = true; const list = report.problems.map((p) => `- ${p}`).join("\n"); return settle(report.problems.join("\n"), `FAILED:\n${list}\nFix these and send it again.`); }
		const html = simDocument(title, `${report.fit ? `simView(${JSON.stringify(report.fit)});\n` : ""}${code}`);
		// The sandbox proved the script; the browser, where there is one, proves the page around it.
		if (!state.noBrowser) {
			let run: DemoRunResult | null = null;
			try { run = await headless.runDemo(buildDemoSrcDoc(html), { settleMs: 700 }); } catch { /* a browser that can't start doesn't undo the proof */ }
			if (run && !run.ok) return settle([...run.pageErrors, ...run.consoleErrors].join("\n"), formatRunResult(run));
		}
		state.passed = { html, report, draft: state.draft! };
		return settle(null, `PASSED. ${report.controls.length} controls work${report.tests.total ? `, ${report.tests.passed} of ${report.tests.total} tests are right` : ""}. Finish with your notes for the teacher.`);
	}
	if (state.noBrowser) return settle(state.noBrowser, `FAILED: free pages can't be checked here (${state.noBrowser}). Build it with write_sim instead.`);
	// Leaving the test out of the next version doesn't make the page right.
	if (!probe && (state.probeSaidNo || state.looking)) probe = state.behaviorProbe;
	let result = await headless.runDemo(buildDemoSrcDoc(draft.html), { ...(probe ? { probe } : {}), exercise: true });
	if (probe) state.probeSaidNo = result.probeResult === false;
	if (state.probeSaidNo || ((strict || state.refused) && (!probe || result.probeResult !== true))) result = { ...result, ok: false, pageErrors: [...result.pageErrors, probe ? PROBE_NEEDED : "This simulation requires a behavioral probe: call run_demo with a probe that changes a control and is true only when the expected result is right."] };
	if (probe) state.behaviorProbe = probe;
	if (result.ok) state.passed = { html: draft.html, draft, ...(probe ? { probe } : {}) };
	return settle(result.ok ? null : [...result.consoleErrors, ...result.failedRequests, ...result.pageErrors].join("\n") || "failed", formatRunResult(result));
}

const simInput = Type.Object({ code: Type.String({ description: "The complete script: one sim({...}) call. Plain JavaScript, no HTML." }) });
const writeDemoInput = Type.Object({
	html: Type.String({ description: "The complete HTML document: <!doctype html>…</html>, all JS inline." }),
	probe: Type.Optional(Type.String({ description: "Optional JS expression checked in the page after it settles." })),
});
const editInput = Type.Object({
	find: Type.String({ description: "Text to replace, copied exactly from the current version. Must occur once." }),
	replace: Type.String({ description: "The new text." }),
});
const runDemoInput = Type.Object({
	probe: Type.Optional(Type.String({ description: "Optional JS expression evaluated in a free page, e.g. \"document.querySelectorAll('input').length === 2\"." })),
});

export function createDemoBuilderTools(
	state: BuilderState,
	headless: HeadlessApi,
	title: string,
	onActivity?: (line: string) => void,
	requireBehaviorProbe = false,
	signal?: AbortSignal,
): Record<string, AgentTool<any>> {
	const check = async (probe?: string): Promise<string> => {
		try { return await prove(state, headless, title, requireBehaviorProbe, probe, onActivity, signal); }
		catch (err) { onActivity?.("run_demo: browser error"); return `CHECK ERROR (retrying may help): ${messageOf(err)}`; }
	};
	const tools: Record<string, AgentTool<any>> = {
		write_sim: {
			name: "write_sim", label: "write_sim",
			description: "Write the simulation script and check it. Replaces any earlier version.",
			parameters: simInput,
			execute: serverExecute("write_sim", simInput, async ({ code }) => {
				if (!code?.trim()) return "ERROR: empty script. Send the full sim({...}) call.";
				state.draft = { kind: "sim", code: cleanSimCode(code) };
				onActivity?.("checking the simulation");
				return check();
			}),
		},
		edit_demo: {
			name: "edit_demo", label: "edit_demo",
			description: "Change one part of the current version and check it again. Cheaper than sending everything.",
			parameters: editInput,
			execute: serverExecute("edit_demo", editInput, async ({ find, replace }) => {
				if (!state.draft) return "ERROR: nothing to edit yet. Call write_sim first.";
				const text = state.draft.kind === "sim" ? state.draft.code : state.draft.html;
				const count = find ? text.split(find).length - 1 : 0;
				if (count !== 1) return `ERROR: "find" occurs ${count} times. Copy a longer, exact piece of the current version, or send the whole version again.`;
				const next = text.replace(find, () => replace);
				state.draft = state.draft.kind === "sim" ? { kind: "sim", code: cleanSimCode(next) } : { kind: "html", html: next };
				return check(state.behaviorProbe);
			}),
		},
	};
	if (!state.noBrowser) {
		tools.write_demo = {
			name: "write_demo", label: "write_demo",
			description: "Write a complete HTML page and check it in a browser. Replaces any earlier version.",
			parameters: writeDemoInput,
			execute: serverExecute("write_demo", writeDemoInput, async ({ html, probe }) => {
				if (!html?.trim()) return "ERROR: empty document — write the full HTML.";
				const clean = cleanHtml(html);
				state.draft = /<\w/.test(clean) ? { kind: "html", html: clean } : draftFromText(html) ?? { kind: "html", html: clean };
				onActivity?.(`write_demo: ${(clean.length / 1024).toFixed(1)} KB`);
				return check(probe?.trim() || undefined);
			}),
		};
		tools.run_demo = {
			name: "run_demo", label: "run_demo",
			description: "Check the current version again, optionally with a probe expression that asserts on page state.",
			parameters: runDemoInput,
			execute: serverExecute("run_demo", runDemoInput, async ({ probe }) => {
				if (!state.draft) return "ERROR: nothing to run — call write_sim or write_demo first.";
				return check(probe?.trim() || state.behaviorProbe);
			}),
		};
	}
	return healToolRecord(tools);
}

function summarizeCounts(result: DemoRunResult): string {
	const counts = [
		result.consoleErrors.length > 0 ? `${result.consoleErrors.length} console error${result.consoleErrors.length === 1 ? "" : "s"}` : null,
		result.pageErrors.length > 0 ? `${result.pageErrors.length} page error${result.pageErrors.length === 1 ? "" : "s"}` : null,
		result.failedRequests.length > 0 ? `${result.failedRequests.length} failed request${result.failedRequests.length === 1 ? "" : "s"}` : null,
	].filter(Boolean);
	return counts.length > 0 ? counts.join(", ") : "ok";
}

function formatRunResult(result: DemoRunResult): string {
	const warned = result.warnings?.length ? ` Worth fixing: ${result.warnings.join(" ")}` : "";
	if (result.ok) {
		const probe =
			result.probeResult !== undefined
				? ` Probe result: ${JSON.stringify(result.probeResult) ?? "undefined"}.`
				: "";
		return `PASSED: no console errors, no uncaught errors, no failed requests.${probe} ${warned} Finish with your notes for the teacher.`;
	}
	const sections: string[] = [`FAILED: ${summarizeCounts(result)}.`];
	if (result.consoleErrors.length > 0)
		sections.push(`Console errors:\n${result.consoleErrors.slice(0, 10).map((e) => `- ${e}`).join("\n")}`);
	if (result.pageErrors.length > 0)
		sections.push(`Uncaught errors:\n${result.pageErrors.slice(0, 10).map((e) => `- ${e}`).join("\n")}`);
	if (result.failedRequests.length > 0)
		sections.push(`Failed requests:\n${result.failedRequests.slice(0, 10).map((r) => `- ${r}`).join("\n")}`);
	if (warned) sections.push(warned.trim());
	sections.push("Fix these and send it again.");
	return sections.join("\n");
}

/** Notes for the teacher, from the engine's own report when the model gave none. */
function notesFor(text: string, report?: SimReport): string | undefined {
	const words = text.replace(/```[\s\S]*?(?:```|$)/g, "").replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").trim().slice(0, 1200);
	if (!report) return words || undefined;
	const facts = [
		report.controls.length ? `Controls: ${report.controls.join(", ")}.` : "",
		report.readouts.length ? `Live values: ${report.readouts.join(", ")}.` : "",
		report.animated ? "It plays, pauses, resets and can be scrubbed back in time." : "",
		report.tests.passed ? `${report.tests.passed} worked example${report.tests.passed === 1 ? "" : "s"} checked.` : "",
	].filter(Boolean).join(" ");
	return [words, facts].filter(Boolean).join("\n") || undefined;
}

/** The demo as the learner first sees it and after trying it. Empty when this model or server can't do that. */
async function picturesOf(html: string, headless: HeadlessApi, engine: PiEngine): Promise<ImageContent[]> {
	if (!engine.model.input?.includes("image") || !headless.screenshotDemo) return [];
	const pictures: ImageContent[] = [];
	for (const png of await headless.screenshotDemo(buildDemoSrcDoc(html))) {
		const fitted = await resizePhoto(png, "image/png", engine.model.inputLimits?.images?.resize, true);
		if (fitted) pictures.push({ type: "image", data: fitted.data, mimeType: fitted.mimeType });
	}
	return pictures;
}

/**
 * The checks can't judge a picture, so the author looks at it and may fix what
 * is wrong. A fix counts only if it passes the same checks, and nothing here can
 * lose the demo that already passed.
 */
async function lookAndFix(
	state: BuilderState,
	headless: HeadlessApi & { timeLeftMs?(): number },
	title: string,
	task: string,
	viaTools: boolean,
	strict: boolean,
	common: { role: "demoBuilder"; engine?: PiEngine; onUsage: (usage: Usage) => void; chatId?: string },
	opts: DemoBuilderOptions,
): Promise<void> {
	if (state.noBrowser) return;
	const time = Math.min(LOOK_TIMEOUT_MS, headless.timeLeftMs?.() ?? LOOK_TIMEOUT_MS);
	if (time < MIN_LOOK_MS) return;
	const limit = AbortSignal.timeout(time);
	const signal = opts.abortSignal ? AbortSignal.any([opts.abortSignal, limit]) : limit;
	try {
		const engine = subagentEngine(common.role, common.engine);
		for (let look = 0; look < MAX_LOOKS; look++) {
			const shown = state.passed!;
			const pictures = await picturesOf(shown.html, headless, engine);
			if (!pictures.length || signal.aborted) return;
			opts.onActivity?.("looking at the finished picture");
			const sim = shown.draft.kind === "sim";
			// Start from what passed, not from a later attempt that didn't.
			Object.assign(state, { looking: true, draft: shown.draft, behaviorProbe: shown.probe, problems: null, repeats: 0, probeSaidNo: false });
			const code = shown.draft.kind === "sim" ? `\`\`\`js\n${shown.draft.code}\n\`\`\`` : `\`\`\`html\n${shown.draft.html}\n\`\`\``;
			const content = [{ type: "text" as const, text: `${task}\n\nThis is your demo:\n${code}\n\nAnd this is how it looks.` }, ...pictures];
			const all = viaTools ? createDemoBuilderTools(state, headless, title, opts.onActivity, strict, signal) : {};
			const tools = [sim ? all.write_sim : all.write_demo, all.edit_demo].filter((tool) => tool !== undefined);
			const result = await runSubagent(tools, {
				...common,
				abortSignal: signal,
				systemPrompt: [ROLE, LOOK_RULES, viaTools ? LOOK_WITH_TOOLS : LOOK_AS_TEXT, ...(sim ? [SIM_FORMAT, SIM_GUIDE] : [PAGE_RULES])].join("\n\n"),
				messages: [{ role: "user", content, timestamp: Date.now() }],
				maxTurns: viaTools ? 4 : 1,
				onToolStart: (toolName) => opts.onActivity?.(toolName),
				shouldStop: () => state.passed !== shown || state.repeats >= 2,
			});
			if (!viaTools) {
				const draft = draftFromText(result.text, !sim);
				if (draft && draft.kind === shown.draft.kind) {
					state.draft = draft;
					await prove(state, headless, title, strict, undefined, opts.onActivity, signal);
				}
			}
			if (state.passed === shown) return;
		}
	} catch {
		// An endpoint that rejects pictures, a slow model, a browser that fails: the passed demo stands.
	}
}

/** Problems with the account or the service: another way of asking changes nothing. */
function isHopeless(message: string): boolean {
	return /\b(?:401|402|403|429)\b|api key|unauthori[sz]ed|authenticat|credential|quota|billing|credit|insufficient|rate.?limit|no configured model|catalog has no model|unavailable model/i.test(message) && !/\btools?\b|function.?call/i.test(message);
}

export async function runDemoBuilder(input: DemoBuilderInput, opts: DemoBuilderOptions = {}): Promise<DemoResult> {
	const host = opts.headless ?? getHeadless();
	if (!host.open) return buildDemo(input, opts, host);
	let session: HeadlessSession;
	try {
		opts.onActivity?.("starting a test browser");
		session = await host.open(opts.abortSignal);
	} catch (err) {
		// The sandbox can be refused, for example when its allowance is used up. Simulations don't need it.
		console.error("[demo builder] no test browser:", err);
		return buildDemo(input, opts, { ...host, unavailableReason: () => messageOf(err) });
	}
	try { return await buildDemo(input, opts, session); }
	finally { await session.close(); }
}

async function buildDemo(input: DemoBuilderInput, opts: DemoBuilderOptions, headless: HeadlessApi & { timeLeftMs?(): number }): Promise<DemoResult> {
	const title = input.title.trim() || "Interactive demo";
	const brief = input.brief.trim() || title;
	const strict = opts.requireBehaviorProbe ?? false;
	const noBrowser = headless.unavailableReason(); const pageFirst = !noBrowser && writesGoodPages(opts.engine?.model);
	// A model that is not known to write good pages has to show that its page is right.
	const state: BuilderState = { draft: null, problems: null, passed: null, repeats: 0, noBrowser, attempts: 0, refused: !pageFirst };
	const fail = (reason: string): DemoResult => ({ title, html: "", tested: true, notes: `FAILED: ${reason}` });

	const task = [
		`Demo title: ${title}`,
		"Brief, from the teacher:",
		brief,
		...(strict ? ["", "This one must include tests with at least one expected value you worked out by hand."] : []),
	].join("\n");
	const common = { role: "demoBuilder" as const, engine: opts.engine, abortSignal: opts.abortSignal, onUsage: (usage: Usage) => opts.onUsage?.(usage), chatId: opts.chatId };

	let words = "";
	let trouble = "";
	// ── 1. with tools ───────────────────────────────────────────────────────
	try {
		const result = await runSubagent(Object.values(createDemoBuilderTools(state, headless, title, opts.onActivity, strict, opts.abortSignal)), {
			...common,
			systemPrompt: (pageFirst ? [ROLE, PAGE_FIRST, PAGE_RULES] : [ROLE, TOOL_RULES, SIM_FORMAT, SIM_GUIDE, ...(noBrowser ? [] : [PAGE_RULES, PAGE_LAST])]).join("\n\n"),
			prompt: task,
			maxTurns: opts.maxSteps ?? 16,
			onToolStart: (toolName) => opts.onActivity?.(toolName),
			// A passing simulation needs no further turn, and a model that repeats one mistake won't stop by itself.
			shouldStop: (_message: AssistantMessage) => (state.passed !== null && state.problems === null && state.draft?.kind === "sim") || state.repeats >= 2,
		});
		words = result.text;
	} catch (err) {
		if (isAbort(err) || opts.abortSignal?.aborted) return fail("the builder was stopped");
		trouble = messageOf(err);
		if (!state.passed && isHopeless(trouble)) return fail(`the builder crashed — ${trouble}`);
	}
	const deliver = async (viaTools: boolean): Promise<DemoResult> => {
		await lookAndFix(state, headless, title, task, viaTools, strict, common, opts);
		if (opts.abortSignal?.aborted) return fail("the builder was stopped");
		const { html, report } = state.passed!;
		return { title, html, tested: true, notes: notesFor(words, report) };
	};
	if (state.passed) return deliver(true);

	// ── 2. as plain text ────────────────────────────────────────────────────
	const inspect = async (text: string): Promise<boolean> => {
		const draft = draftFromText(text, !state.noBrowser && !strict && !state.refused);
		if (!draft) return false;
		state.draft = draft;
		try { await prove(state, headless, title, strict, undefined, opts.onActivity, opts.abortSignal); } catch (err) { state.problems = messageOf(err); }
		return true;
	};
	if (words && !state.draft) await inspect(words);
	const rounds = opts.maxTextRounds ?? 5;
	const seen = new Set<string>(); let restarted = 0;
	for (let round = 0; round < rounds && !state.passed; round++) {
		// Every attempt starts a fresh, short conversation: small context windows fill up quickly.
		const previous = state.draft?.kind === "sim" ? state.draft.code : null;
		// A model that makes the same mistake again is stuck on it. Take the script away and ask for another approach.
		const stuck = previous !== null && (seen.has(previous) || state.repeats > restarted); restarted = stuck ? state.repeats : Math.min(restarted, state.repeats);
		if (previous !== null) seen.add(previous);
		const prompt = stuck && state.problems
			? `${task}\n\nAn earlier script failed with this problem:\n${state.problems}\n\nDo not repeat that script. Start again in a simpler way: compute values with const inside draw and the readouts, straight from c.p and c.t, and use setup and rates only if something moves by a law.`
			: previous && state.problems
			? `${task}\n\nThis is the script so far:\n\`\`\`js\n${previous}\n\`\`\`\n\nIt was checked and has these problems:\n${state.problems}\n\nFix them. Reply with the complete corrected script.`
			: `${task}\n\nWrite the script now.`;
		opts.onActivity?.(previous ? "fixing the simulation" : "writing the simulation");
		try {
			const result = await runSubagent([], { ...common, systemPrompt: [ROLE, TEXT_RULES, SIM_FORMAT, SIM_GUIDE].join("\n\n"), prompt, maxTurns: 1 });
			trouble = "";
			if (await inspect(result.text)) words = result.text;
			else if (!state.draft) trouble = `the model answered without a demo${result.text ? ` (${result.text.slice(0, 200)})` : ""}`;
		} catch (err) {
			if (isAbort(err) || opts.abortSignal?.aborted) return fail("the builder was stopped");
			trouble = messageOf(err);
			if (isHopeless(trouble) || round > 0) break;
		}
	}
	if (state.passed) return deliver(false);
	if (state.draft) return fail(`the demo never passed its checks after ${state.attempts} attempts (${(state.problems ?? trouble).replace(/\n/g, " | ").slice(0, 600)}).`);
	return fail(`the builder never wrote a demo${trouble ? `: ${trouble}` : ""}.`);
}
