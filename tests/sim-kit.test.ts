/** The simulation engine: what it accepts, what it refuses, and building with any kind of model. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseStep } from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import { runDemoBuilder, writesGoodPages } from "../src/agent/subagents/demo-builder.ts";
import { cleanSimCode, draftFromText, shareConstants } from "../src/agent/subagents/demo-draft.ts";
import type { HeadlessApi } from "../src/agent/subagents/headless.ts";
import { checkSimCode } from "../src/agent/subagents/sim-check.ts";
import { SIM_EXAMPLE_CROSSING, SIM_EXAMPLE_FORMULA, SIM_EXAMPLE_MOTION } from "../src/agent/subagents/sim-guide.ts";
import { buildDemoSrcDoc, downloadableDemo, isSimDocument, simCode, simDocument } from "../src/core/demo-document.ts";
import { format, Sim } from "../src/sim-kit/model.ts";

const problems = async (code: string, requireTest = false) => (await checkSimCode(code, { requireTest })).problems.join("\n");

describe("simulation checks (script sandbox, no browser)", () => {
	it("the bundled engine matches its source", () => {
		const run = spawnSync(process.execPath, ["scripts/build-sim-kit.mjs", "--check"], { encoding: "utf8" });
		assert.equal(run.status, 0, run.stderr);
	});
	for (const [name, code] of Object.entries({ motion: SIM_EXAMPLE_MOTION, formula: SIM_EXAMPLE_FORMULA, crossing: SIM_EXAMPLE_CROSSING })) it(`passes the ${name} example that models are shown`, async () => {
		const report = await checkSimCode(code, { requireTest: true });
		assert.deepEqual(report.problems, []);
		assert.equal(report.tests.passed, 1);
	});
	it("lets setup use a value it is still returning, and explains one it can't work out", async () => {
		const sim = (p: string) => `sim({ controls: { a: { min: 60, max: 140, value: 100 } }, setup(c) { return { q: (c.p.a - 10) / 2, p: ${p} }; }, draw(c) { c.dot([c.s.q, c.s.p]); }, view: { x: [0, 100], y: [0, 100] }, readouts: { Price: (c) => c.s.p }, tests: [{ set: { a: 100 }, expect: { Price: 55 } }] });`;
		assert.equal(await problems(sim("c.p.a - c.s.q")), "");
		assert.match(await problems(sim("c.p.a - c.s.quantity")), /"p" came out as NaN\.[\s\S]*c\.s\.quantity does not exist/);
	});
	it("reports every mistake at once, with the line it is on", async () => {
		const found = await problems(`sim({
  controls: { length: { min: 1, max: 3, value: 1 } },
  setup(c) { return { theta: 0.5, omega: 0 }; },
  rates(c) { return { omega: -9.81 / c.p.length * Math.sin(c.s.theta) }; },
  draw(c) {
    c.line([0, 0], [c.s.angle, -1]);
    c.circle([0, 0], "big");
  },
  readouts: { Period: (c) => 2 * Math.PI * Math.sqrt(L / 9.81) },
});`);
		assert.match(found, /line\(\).*\(line 6: c\.line\(\[0, 0\], \[c\.s\.angle, -1\]\);\)/);
		assert.match(found, /circle\(\).*\(line 7: /);
		assert.match(found, /readout "Period": .*not defined.*exists only there/);
		assert.match(await problems(`sim({ setup() { return { theta: 0.5, omega: 0 }; }, rates(c) { return { omega: -Math.sin(c.s.theta) }; }, draw(c) { c.dot([Math.sin(c.s.theta), 0]); } });`), /gives no rate for theta/);
	});
	it("accepts text and curves given as objects", async () => {
		assert.equal(await problems(`sim({ view: { x: [-2, 2], y: [-2, 2] }, draw(c) { c.text([0, 0], { words: "Hi" }); c.curve({ x: (t) => Math.cos(t), y: (t) => Math.sin(t) }); c.curve({ y: (x) => x * x }); } });`), "");
	});
	it("names what was missing instead of only reporting NaN", async () => {
		const sim = (draw: string) => `sim({ controls: { length: { min: 1, max: 3, value: 1 } }, setup(c) { return { angle: 0.5, w: 0 }; }, rates(c) { return { angle: c.s.w, w: -9.81 / c.p.length * Math.sin(c.s.angle) }; }, draw(c) { ${draw} } });`;
		assert.match(await problems(sim("c.line([0, 0], [c.s.theta, -1]);")), /c\.s\.theta does not exist\..*State from setup\(c\): angle, w\./);
		assert.match(await problems(sim("c.line([0, 0], [c.s.length, -1]);")), /c\.s\.length does not exist\. That is a control: use c\.p\.length\./);
		assert.match(await problems(sim("c.line([0, 0], [c.angle * 2, -1]);")), /c\.angle is a drawing function\. For the value write c\.s\.angle\./);
		assert.equal(await problems(sim("if (c.s.never) return; c.line([0, 0], [c.length * Math.sin(c.p.angle), c.w - 1]);")), "", "a control or state value read straight from c works, and an unused optional name is no mistake");
	});
	it("explains each common mistake in words a model can act on", async () => {
		const cases: [string, RegExp][] = [
			["sim({ draw(c) { while (true) {} } })", /never finishes/],
			["sim({ view: { x: [0, 10], y: [0, 10] }, draw(c) { c.circle([400, 300], 20) } })", /Nothing is visible.*view units, not pixels/],
			["sim({ controls: { a: { min: 0, max: 1 } }, draw(c) { c.dot([c.s.q, 1]) } })", /dot\(\): center/],
			["sim({ controls: { a: { min: 0, max: 3 } }, draw(c) { c.dot([1, 1]) } })", /control "A" changes nothing/],
			["sim({ setup: () => ({ x: 0 }), step(c) { }, draw(c) { c.dot([c.s.x, 1]) } })", /does not change while it plays/],
			["sim({ draw(c) { c.dot([1, 1]) }, onTick() {} })", /Unknown field "onTick"/],
			["sim({\n draw(c) { c.dot([1 1]) } })", /line 2/],
			["sim({ setup: () => ({ x: 0 }), rates: () => ({ y: 1 }), draw(c) { c.dot([c.s.x, 1]) } })", /did not return a starting value/],
			["const x = 1;", /never called sim/],
			["sim({ controls: { a: { min: 1, max: 3 } }, readouts: { Twice: (c) => c.p.a * 3 }, draw(c) { c.dot([c.p.a, 0]) }, tests: [{ set: { a: 2 }, expect: { Twice: 4 } }] })", /Test 1 failed.*"Twice" was 6, expected 4/],
		];
		for (const [code, expected] of cases) assert.match(await problems(code), expected, code);
		assert.match(await problems("sim({ draw(c) { c.dot([1, 1]) } })", true), /Add a test.*First add a readout/s);
	});
	it("catches a value that drifts, which a check at the start would miss", async () => {
		// Written by a 7B model: a crossing point treated as something that moves.
		const market = (test: string) => `sim({ controls: { a: { min: 60, max: 140, value: 80 } }, setup: () => ({ q: 0 }), rates: (c) => ({ q: (c.p.a - 10) / 2 }), view: { x: [0, 2000], y: [0, 1] }, draw(c) { c.dot([c.s.q, 0]) }, readouts: { Quantity: (c) => c.s.q }, tests: [${test}] });`;
		assert.match(await problems(market('{ set: { a: 100 }, expect: { Quantity: 0 } }'), true), /add after: 2/);
		assert.match(await problems(market('{ set: { a: 100 }, after: 2, expect: { Quantity: (100 - 10) / 2 } }'), true), /Test 1 failed.*was 90, expected 45/);
	});
	it("does not let a wide tolerance pass a wrong answer", async () => {
		assert.match(await problems("sim({ draw(c) { c.dot([1, 1]) }, readouts: { Price: () => 100 }, tests: [{ expect: { Price: 55 }, within: 60 }] })"), /Test 1 failed/);
		assert.match(await problems("sim({ draw(c) { c.dot([1, 1]) }, readouts: { Price: () => 100 }, tests: [{ expect: {} }] })"), /expects nothing/);
	});
	it("shares a constant of the controls that was declared inside one function", async () => {
		const code = `sim({ controls: { length: { min: 1, max: 3, value: 1 }, gravity: { min: 5, max: 15, value: 10 } }, setup(c) { const L = c.p.length; const g = c.p.gravity; return { angle: 0.5, w: 0 }; }, rates(c) { return { angle: c.s.w, w: -(g / L) * Math.sin(c.s.angle) }; }, draw(c) { c.dot([Math.sin(c.s.angle), -Math.cos(c.s.angle)]) }, readouts: { Period: (c) => 2 * Math.PI * Math.sqrt(L / g) }, tests: [{ set: { length: 2, gravity: 8 }, after: 2, expect: { Period: 2 * Math.PI * Math.sqrt(2 / 8) } }] });`;
		const before = (await checkSimCode(code, { requireTest: true })).problems;
		assert.ok(before.length);
		let next = code;
		for (let i = 0; i < 3; i++) next = shareConstants(next, (await checkSimCode(next, { requireTest: true })).problems) ?? next;
		assert.match(next, /^sim\.shared\(/);
		assert.deepEqual((await checkSimCode(next, { requireTest: true })).problems, []);
	});
	it("does not share a value that changes during the run", () => {
		const missing = ["in rates: 'angle' is not defined"];
		assert.equal(shareConstants("sim({ setup(c) { const angle = c.p.start; return { angle, w: 0 }; }, rates: (c) => ({ w: -angle }) })", missing), null);
		assert.equal(shareConstants("sim({ setup(c) { const angle = c.p.start; }, draw(c) { const angle = c.s.angle; }, rates: (c) => ({ w: -angle }) })", missing), null);
		assert.equal(shareConstants("sim({ step(c) { let angle = c.p.start; angle += 1; }, rates: (c) => ({ w: -angle }) })", missing), null);
		assert.equal(shareConstants("sim({ setup(c) { const angle = c.random(); }, rates: (c) => ({ w: -angle }) })", missing), null);
	});
	it("accepts a view that the camera can step back from, and refuses one that is far off", async () => {
		const swing = (x: string) => `sim({ view: { x: ${x}, y: [-1, 1] }, draw(c) { c.dot([2 * Math.sin(c.t), 0]) } })`;
		assert.equal(await problems(swing("[-1, 1]")), "");
		assert.match(await problems(swing("[-0.05, 0.05]")), /leaves the picture/);
		// A function's line may run off the edge. The sandbox once widened the view to follow it.
		const sloping = await checkSimCode("sim({ view: { x: [0, 80], y: [0, 160] }, draw(c) { c.curve((x) => 60 - x); c.curve((x) => 40 - x, { under: true }); } })");
		assert.deepEqual(sloping.problems, []);
		assert.equal(sloping.fit, undefined);
	});
	it("refuses a drawing that can't be read", async () => {
		const draw = (body: string, rest = "") => `sim({ view: { x: [0, 10], y: [0, 10] }, draw(c) { ${body} }${rest} })`;
		const cases: [string, RegExp][] = [
			[draw('for (let i = 0; i < 16; i++) c.dot([i % 4 * 3, Math.floor(i / 4) * 3], { label: "p" + i })'), /There are 16 labels in the picture/],
			[draw('for (let i = 0; i < 6; i++) c.note("Sentence number " + i + " is here.")\nc.dot([5, 5])'), /There are 6 sentences under the picture/],
			[draw('c.dot([5, 5], { label: "the ambulance that is driving to the hospital" })'), /is too long.*c\.note/],
			[draw("c.ball([1, 1], 1); c.ball([9, 9], 1); c.rect([5, 5], 0.1, 0.05)"), /only \d pixels wide.*too small to recognize/],
			[draw('for (let i = 0; i < 12; i++) c.text([5, 5], "a longer name " + i, { size: 20 })\nfor (let y = 0; y < 10; y += 0.2) c.line([0, y], [10, y])'), /Hard to read/],
		];
		for (const [code, message] of cases) assert.match(await problems(code), message, code);
	});
	it("shows a small drawing large, and leaves waves and roads out of it", async () => {
		assert.deepEqual((await checkSimCode("sim({ view: { x: [-100, 100], y: [-100, 100] }, draw(c) { c.ball([0, 0], 8); c.ball([20, 5 * Math.sin(c.t)], 8) } })")).fit!.x.map(Math.round), [-13, 33]);
		const wave = await checkSimCode("sim({ view: { x: [-10, 10], y: [-6, 6] }, draw(c) { c.line([-80, 0], [80, 0]); c.circle([0, 0], 1 + 30 * c.t); c.dot([0, 0]) } })");
		assert.deepEqual([wave.problems, wave.fit], [[], undefined]);
	});
	it("accepts a control that belongs to one of several views", async () => {
		const code = (when: string) => `sim({ view: { x: [0, 2], y: [0, 2] }, controls: { scene: { options: ["A", "B"] }, eye: { min: 0, max: 2${when} }, idle: { min: 0, max: 1 } }, draw(c) { c.dot([1, 1]); if (c.p.scene === "B") c.dot([c.p.eye, 2]); } })`;
		for (const when of ["", ', when: (c) => c.p.scene === "B"']) assert.match(await problems(code(when)), /^The control "Idle" changes nothing[^\n]*$/);
	});
	it("names the line that took the arcsine of too much", async () => {
		const text = await problems("sim({ view: { x: [-2, 2], y: [-2, 2] }, controls: { n: { min: 1, max: 1.5 } }, draw(c) {\n const out = Math.asin(c.p.n * 0.9);\n c.line([0, 0], [Math.sin(out), Math.cos(out)]) } })");
		assert.match(text, /Math\.asin got 1\.\d+, outside -1 to 1.*line 2: const out/);
		assert.equal(Math.asin(2), NaN, "Math is put back");
	});
	it("says which rate is always 0 when the drawing runs away", async () => {
		assert.match(await problems("sim({ view: { x: [-2, 2], y: [-2, 2] }, setup: () => ({ angle: 1, w: 9 }), rates: (c) => ({ angle: c.s.w, w: 0 }), draw(c) { c.dot([c.s.angle, 0]) } })"), /leaves the picture.*rates\(c\) gives 0 for w the whole time/);
	});
	it("checks the other pictures, the question and the sound too", async () => {
		const with_ = (rest: string) => `sim({ view: { x: [0, 1], y: [0, 1] }, draw(c) { c.dot([0.5, 0.5]) }, ${rest} })`;
		assert.equal(await problems(with_('pictures: [{ title: "Side", view: { x: [0, 1], y: [0, 1] }, draw(c) { c.dot([0.5, 0.5]) } }], ask: { question: "Q?", options: ["A", "B"], answer: "b" }, sound: (c) => 440')), "");
		assert.match(await problems(with_('pictures: [{ title: "Side", view: { x: [0, 1], y: [0, 1] }, draw(c) { c.dot([0.5, NaN]) } }]')), /draw.*NaN/);
		assert.match(await problems(with_('ask: { question: "Q?", options: ["A", "B"], answer: "C" }')), /answer must be one of its options/);
		assert.match(await problems(with_('sound: (c) => "loud"')), /pitch in hertz/);
	});
	it("has no way out of the sandbox", async () => {
		for (const name of ["process", "require", "fetch", "XMLHttpRequest", "globalThis.document"]) assert.match(await problems(`if (typeof ${name} !== "undefined") throw new Error("reachable"); sim({ draw(c) { c.dot([1, 1]) } })`), /^$/, name);
		assert.notEqual(await problems('import("node:fs").then((fs) => fs); sim({ draw(c) { throw new Error("still checked") } })'), "");
	});
	it("a heavy script can't use up the server's memory", async () => {
		assert.notEqual(await problems("const a = []; for (;;) a.push(new Array(1e5).fill(1)); sim({ draw(c) {} })"), "");
		assert.equal(await problems(SIM_EXAMPLE_FORMULA), "", "the next check starts clean");
	});
});

describe("simulation model", () => {
	it("accepts the loose shapes that models write", () => {
		const sim = new Sim({
			parameters: [{ name: "mass", label: "Mass (kg)", min: "1", max: "5", default: 2 }, { id: "mode", options: { a: "First", b: "Second" } }],
			outputs: [{ name: "Double", value: (c: any) => c.params.mass * 2 }],
			update(c: any) { c.state.x = c.time; }, init: () => ({ x: 0 }), render(c: any) { c.line(0, 0, 1, 1); c.text("hi", 1, 1); c.circle(1, 2, 0.1, "red"); },
		});
		assert.deepEqual(sim.settings(), { "Mass (kg)": 2, mode: undefined, Mode: "a" }.Mode ? { "Mass (kg)": 2, Mode: "a" } : {});
		assert.equal(sim.value(sim.spec.readouts[0]!), 4);
		assert.deepEqual(sim.frame().map((s) => s.kind), ["path", "text", "disc"]);
	});
	it("looks ahead without changing the run, even when the script moves its own controls", () => {
		const sim = new Sim({ view: { x: [0, 1], y: [0, 1] }, controls: { tax: { min: 0, max: 2, value: 0 } }, setup: () => ({ x: 0 }), step(c: any) { c.p.tax = 1; c.s.x += c.dt; }, draw(c: any) { c.dot([c.s.x, 0]); } });
		assert.ok(sim.ahead(sim.main).x[1]! > 2); assert.deepEqual([sim.p, sim.s, sim.t], [{ tax: 0 }, { x: 0 }, 0]);
	});
	it("learns which controls need a fresh start", () => {
		const sim = new Sim({ controls: { a: { min: 0, max: 9 }, b: { min: 0, max: 9 } }, setup: (c: any) => ({ x: c.p.a }), step(c: any) { c.s.x += c.p.b; }, draw(c: any) { c.dot([c.s.x, 0]); } });
		assert.equal(sim.set("a", 1), true);
		assert.equal(sim.set("b", 1), false);
	});
	it("repeats a random run exactly after a reset", () => {
		const sim = new Sim({ setup: () => ({ x: 0 }), step(c: any) { c.s.x += Math.random(); }, draw(c: any) { c.dot([c.s.x, 0]); } });
		const run = () => { sim.reset(); for (let i = 0; i < 20; i++) sim.tick(); return sim.s.x; };
		assert.equal(run(), run());
	});
	it("follows a stated law accurately, at the step size it uses on screen", () => {
		const sim = new Sim({ setup: () => ({ x: 1, v: 0, pair: [1, 2] }), rates: (c: any) => ({ x: c.s.v, v: -4 * c.s.x, pair: [0, 1] }), draw(c: any) { c.dot([c.s.x, 0]); } });
		for (let i = 0; i < 1200; i++) sim.tick();
		assert.ok(Math.abs(sim.s.x - Math.cos(2 * sim.t)) < 1e-6, "ten seconds of an oscillator");
		assert.ok(Math.abs(sim.s.pair[1] - 12) < 1e-9);
	});
	it("formats values for people", () => {
		assert.deepEqual([0, 3.14159, 42.123, 12345.6, 0.00001234, true].map((v) => format(v)), ["0.00", "3.14", "42.1", "12,346", "1.23 × 10⁻⁵", "Yes"]);
	});
});

describe("simulation document", () => {
	it("stores only the script, and adds the engine when it is shown or downloaded", () => {
		const html = simDocument("A <b> & c", "sim({ about: '</script><!--', draw(c) {} })");
		assert.ok(html.length < 500);
		assert.ok(isSimDocument(html));
		assert.match(simCode(html), /^sim\(\{/);
		assert.equal(html.match(/<\/script>/g)!.length, 1, "the script can't close its own element");
		const shown = buildDemoSrcDoc(html, { dark: true });
		assert.match(shown, /data-theme="dark"/);
		assert.match(shown, /default-src 'none'/, "a simulation has no network access");
		assert.ok(downloadableDemo(html).length > 30_000);
		assert.equal(downloadableDemo("<p>free page</p>"), "<p>free page</p>");
	});
});

describe("finding the demo in a reply", () => {
	const call = "sim({ draw(c) { c.dot([1, 1]); } });";
	for (const [name, text] of Object.entries({
		fence: `Here you go:\n\`\`\`js\n${call}\n\`\`\`\nTry it!`, "unclosed fence": `\`\`\`javascript\n${call}`, "script tag": `\`\`\`html\n<html><body><script>\n${call}\n</script></body></html>\n\`\`\``,
		"no fence": `Sure.\n${call}\nThis draws a dot.`, "escaped twice": JSON.stringify(`// demo\n${call}`), "after thinking": `<think>sim({ bad</think>\n\`\`\`\n${call}\n\`\`\``, "bare object": "```js\n{ draw(c) { c.dot([1, 1]); } }\n```",
	})) it(name, async () => {
		const draft = draftFromText(text);
		assert.equal(draft?.kind, "sim");
		assert.equal(await problems((draft as { code: string }).code), "");
	});
	it("repairs a stray comma and the tool's name used as the function", async () => {
		const draft = draftFromText("```js\nwrite_sim({\n  view: { x: [0, 2], y: [0, 2] },\n  , draw(c) { c.dot([1, 1]); },\n});\n```");
		assert.equal(await problems((draft as { code: string }).code), "");
		assert.match(cleanSimCode("write_sim({ draw(c) { c.dot([1, 1]); } });"), /^sim\(\{/);
	});
	it("leaves plain words and working code alone", () => {
		assert.equal(draftFromText("I cannot build this."), null);
		assert.equal(cleanSimCode(`const g = 9.81;\n${call}\nfunction later() {}`), `const g = 9.81;\n${call}\nfunction later() {}`);
	});
});

describe("building with any model", () => {
	const none: HeadlessApi = { available: () => false, unavailableReason: () => "no browser", runDemo: async () => { throw new Error("no browser"); }, renderSvg: async () => { throw new Error("no"); }, renderPdfPages: async () => [] };
	const GOOD = "sim({ controls: { a: { min: 1, max: 3 } }, draw(c) { c.dot([c.p.a, 1]); }, readouts: { Twice: (c) => c.p.a * 2 }, tests: [{ set: { a: 2 }, expect: { Twice: 2 * 2 } }] });";
	const BAD = "sim({ draw(c) { c.dot([c.s.nope, 1]); }, readouts: { One: () => 1 }, tests: [{ expect: { One: 1 } }] });";
	const tool = (toolName: string, args: Record<string, unknown>, id: string) => fauxAssistantMessage([fauxToolCall(toolName, args as never, { id })], { stopReason: "toolUse" });
	function engine(steps: FauxResponseStep[], onCall?: (context: any) => void): PiEngine {
		const faux = createFauxCore({ tokenSize: { min: 64, max: 64 } });
		faux.setResponses(steps);
		return { model: faux.getModel(), streamFn: (m: any, c: any, o: any) => { onCall?.(c); return faux.streamSimple(m, c, o); } } as PiEngine;
	}
	const brief = { title: "T", brief: "b" };

	it("with tools: fixes one part, stops as soon as it passes, and needs no browser", async () => {
		let calls = 0;
		const result = await runDemoBuilder(brief, { headless: none, engine: engine([tool("write_sim", { code: BAD }, "1"), tool("edit_demo", { find: "c.s.nope", replace: "c.t" }, "2"), fauxAssistantMessage("unused")], () => calls++) });
		assert.match(simCode(result.html), /c\.dot\(\[c\.t, 1\]\)/);
		assert.equal(calls, 2);
	});
	it("without tool support: asks for plain text instead", async () => {
		const seen: number[] = [];
		const result = await runDemoBuilder(brief, { headless: none, engine: engine([
			fauxAssistantMessage([], { stopReason: "error", errorMessage: "400 registry/model does not support tools" }),
			fauxAssistantMessage("```js\n" + BAD + "\n```"), fauxAssistantMessage("```js\n" + GOOD + "\n```"),
		], (c) => seen.push(c.messages.length)) });
		assert.equal(simCode(result.html), GOOD);
		assert.match(result.notes!, /Controls: A/);
	});
	it("uses code that a model wrote in its reply instead of calling the tool", async () => {
		const result = await runDemoBuilder(brief, { headless: none, engine: engine([fauxAssistantMessage("Here:\n```js\n" + GOOD + "\n```")]) });
		assert.equal(simCode(result.html), GOOD);
	});
	it("starts with a whole page only where the model writes good ones and a browser can test them", () => {
		for (const [id, provider] of [["sonnet", "claude-code"], ["claude-sonnet-5-6", "anthropic"], ["anthropic/claude-opus-5-6", "openrouter"], ["gpt-6-sol", "chatgpt"], ["gemini-3-pro", "google"]]) assert.equal(writesGoodPages({ id: id!, provider }), true, id);
		for (const id of ["qwen2.5-7b", "gemma3:4b", "claude-3-haiku-20240307", "gpt-5-mini", "openai/gpt-oss-120b", "gemini-3-flash-lite", "my-model"]) assert.equal(writesGoodPages({ id }), false, id);
	});
	it("asks a model it doesn't know for a proof that its page is right", async () => {
		const page = "<!doctype html><html><body><p>works</p></body></html>"; let probed = 0;
		const headless: HeadlessApi = { ...none, available: () => true, unavailableReason: () => null, runDemo: async (_html, o) => ({ consoleErrors: [], pageErrors: [], failedRequests: [], ok: true, ...(o?.probe ? { probeResult: ++probed > 0 } : {}) }) };
		const result = await runDemoBuilder(brief, { headless, maxSteps: 2, maxTextRounds: 0, engine: engine([tool("write_demo", { html: page }, "1"), tool("run_demo", { probe: "true" }, "2")]) });
		assert.equal(result.html, page); assert.equal(probed, 1);
	});
	it("keeps the last version that passed", async () => {
		const page = "<!doctype html><html><body><p>works</p></body></html>";
		const headless: HeadlessApi = { ...none, available: () => true, unavailableReason: () => null, runDemo: async (html) => html.includes("broken") ? { consoleErrors: ["x"], pageErrors: [], failedRequests: [], ok: false } : { consoleErrors: [], pageErrors: [], failedRequests: [], probeResult: true, ok: true } };
		const result = await runDemoBuilder(brief, { headless, maxSteps: 2, engine: engine([tool("write_demo", { html: page, probe: "true" }, "1"), tool("write_demo", { html: page.replace("works", "broken") }, "2")]) });
		assert.equal(result.html, page);
	});
	it("does not retry a refused key", async () => {
		let calls = 0;
		const result = await runDemoBuilder(brief, { headless: none, engine: engine([fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 invalid api key" }), fauxAssistantMessage("no")], () => calls++) });
		assert.equal(result.html, "");
		assert.equal(calls, 1);
		assert.match(result.notes!, /invalid api key/);
	});
	it("takes a script away from a model that keeps sending it back", async () => {
		const prompts: string[] = [];
		const reply = (text: string): FauxResponseStep => (context: any) => { prompts.push(JSON.stringify(context.messages)); return fauxAssistantMessage(text); };
		const bad = "```js\n" + BAD + "\n```";
		const result = await runDemoBuilder(brief, { headless: none, engine: engine([reply(bad), reply(bad), reply("```js\n" + SIM_EXAMPLE_MOTION + "\n```")]) });
		assert.ok(result.html);
		assert.match(prompts[1]!, /This is the script so far/);
		assert.match(prompts[2]!, /Do not repeat that script/);
	});
	it("a model that repeats one mistake is moved on, and a wrong simulation is never delivered", async () => {
		const result = await runDemoBuilder(brief, { headless: none, maxTextRounds: 1, engine: engine([...Array.from({ length: 3 }, (_, i) => tool("write_sim", { code: BAD }, String(i))), fauxAssistantMessage("```js\n" + BAD + "\n```")]) });
		assert.equal(result.html, "");
		assert.match(result.notes!, /^FAILED: the demo never passed its checks after 4 attempts/);
	});
});
