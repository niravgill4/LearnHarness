/**
 * Proves a simulation before a learner sees it. Runs without a page, so the
 * same proof works in a browser, on a server and inside the script sandbox.
 */
import { Sim, type Value } from "./model.ts";
import type { Shape, Vec } from "./shapes.ts";

export interface SimReport { ok: boolean; problems: string[]; notes: string[]; tests: { passed: number; total: number }; controls: string[]; readouts: string[]; animated: boolean; fit?: { x: Vec; y: Vec } }

/** Called before every author callback batch; the sandbox uses it to restart its loop timer. */
export type Heartbeat = () => void;

const round = (n: number) => Number(n.toPrecision(5));
function fingerprint(shapes: Shape[], values: Value[]): string {
	return JSON.stringify([shapes.map((q) => q.kind === "path" ? [q.pts.map((p) => p.map(round)), q.stroke, q.fill] : q.kind === "disc" ? [q.at.map(round), round(q.r), q.fill, q.stroke] : [q.at.map(round), q.text, q.color]), values.map((v) => typeof v === "number" ? round(v) : v)]);
}

export function checkSim(raw: unknown, options: { requireTest?: boolean; beat?: Heartbeat; now?: () => number; budgetMs?: number } = {}): SimReport {
	const problems: string[] = [], notes: string[] = []; const beat = options.beat ?? (() => {}); const now = options.now ?? (() => Date.now()); const budget = options.budgetMs ?? 6000; const began = now();
	const report: SimReport = { ok: false, problems, notes, tests: { passed: 0, total: 0 }, controls: [], readouts: [], animated: false };
	const add = (text: string) => { if (!problems.includes(text) && problems.length < 8) problems.push(text); };
	// "NaN" alone sends a small model in circles. The name that was missing tells it what to fix.
	const misses = new Set<string>();
	const attempt = (where: string, f: () => void) => { misses.clear(); try { f(); return true; } catch (e) { for (const line of (e instanceof Error ? e.message : String(e)).split("\n")) add(`${where ? `With ${where}: ` : ""}${line}`); for (const line of misses) add(line); return false; } };
	// Where things were drawn, to compare with the view. Function curves may run off the edge.
	const seen: { x: Vec; y: Vec } = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] }; let outside = "";
	const follow = (sim: Sim, shapes: Shape[], where: string, slack: number) => {
		if (sim.spec.three || typeof sim.spec.view === "function" || typeof sim.spec.view?.x === "function" || typeof sim.spec.view?.y === "function") return; const b = sim.bounds();
		for (const q of shapes) { if (q.kind === "text" || (q.kind === "path" && (q.free || q.arrow))) continue; for (const p of q.kind === "path" ? q.pts : [q.at]) { const r = q.kind === "disc" && !q.px ? q.r : 0; for (const [k, i] of [["x", 0], ["y", 1]] as const) { const lo = p[i]! - r, hi = p[i]! + r, m = (b[k][1]! - b[k][0]!) * slack; seen[k] = [Math.min(seen[k][0]!, lo), Math.max(seen[k][1]!, hi)]; if (!outside && (lo < b[k][0]! - m || hi > b[k][1]! + m)) outside = `a ${q.kind === "disc" ? "circle" : "line"} at [${p.map(round).join(", ")}]${where}`; } } }
	};
	const make = () => { beat(); return new Sim(raw, misses); };
	/** Advance to a time. False when the time budget ran out first. */
	const run = (sim: Sim, seconds: number, limit = 1500) => { const start = now(); const end = sim.t + seconds; while (sim.t < end - sim.spec.dt / 2 && !sim.done) { beat(); sim.tick(); if (now() - start > limit) return false; } return true; };
	const look = (sim: Sim, where = "", slack = 0.12) => {
		const wrong: string[] = []; const part = <T>(f: () => T): T | undefined => { beat(); try { return f(); } catch (e) { wrong.push(e instanceof Error ? e.message : String(e)); return undefined; } };
		const shapes = part(() => sim.frame()) ?? []; follow(sim, shapes, where, slack);
		const values = sim.spec.readouts.map((r) => part(() => { const v = sim.value(r); if (v === undefined || v === null || (typeof v === "number" && Number.isNaN(v))) throw new Error(`readout "${r.label}" returned ${v}`); return v; }) as Value);
		for (const g of sim.spec.graphs) part(() => { beat(); if (g.curve) { const x = sim.resolve(g.x, "graph x") ?? [0, 10]; for (let i = 0; i < g.series.length; i++) { let any = false; for (let k = 0; k <= 20; k++) any = Number.isFinite(sim.sample(g, i, x[0]! + (x[1]! - x[0]!) * k / 20)) || any; if (!any) throw new Error(`graph "${g.title}": "${g.series[i]!.name}" has no finite values`); } } else for (let i = 0; i < g.series.length; i++) if (Number.isNaN(sim.sample(g, i))) throw new Error(`graph "${g.title}": "${g.series[i]!.name}" returned NaN`); });
		for (const d of sim.spec.drags) part(() => sim.handle(d));
		if (wrong.length) throw new Error(wrong.join("\n"));
		return { shapes, print: fingerprint(shapes, values) + (sim.spec.graphs.filter((g) => g.curve).map((g) => { const x = sim.resolve(g.x, "graph x") ?? [0, 10]; return g.series.map((_, i) => [0.23, 0.51, 0.87].map((f) => sim.sample(g, i, x[0]! + (x[1]! - x[0]!) * f))); })).join("|") };
	};
	let first: Sim | undefined;
	if (!attempt("", () => { first = make(); })) return report;
	const sim = first!; const { spec } = sim; report.controls = spec.controls.map((c) => c.label); report.readouts = spec.readouts.map((r) => r.label);
	let still = "";
	const works = attempt("", () => {
		const start = look(sim, "", 0.04); still = start.print;
		const inside = (q: Shape) => { const b = sim.bounds(); const mx = (b.x[1]! - b.x[0]!) * 0.02, my = (b.y[1]! - b.y[0]!) * 0.02; const pts = q.kind === "path" ? q.pts : [q.at]; const lo = [0, 1].map((i) => Math.min(...pts.map((p) => p[i]!)) - (q.kind === "disc" && !q.px ? q.r : 0)), hi = [0, 1].map((i) => Math.max(...pts.map((p) => p[i]!)) + (q.kind === "disc" && !q.px ? q.r : 0)); return hi[0]! >= b.x[0]! - mx && lo[0]! <= b.x[1]! + mx && hi[1]! >= b.y[0]! - my && lo[1]! <= b.y[1]! + my; };
		if (spec.draw) {
			if (!start.shapes.length) add("draw(c) drew nothing at the start. Call c.line, c.circle, c.curve and so on.");
			else if (!start.shapes.some(inside)) { const p = start.shapes[0]!; const at = p.kind === "path" ? p.pts[0]! : p.at; const b = sim.bounds(); add(`Nothing is visible: the first shape is at [${at.map(round).join(", ")}], but the view shows x ${b.x.map(round).join(" to ")} and y ${b.y.map(round).join(" to ")}. Draw in view units, not pixels, or change view.`); }
		}
		let moved = false;
		for (const s of [0.5, 0.5, 1, 3]) { if (!run(sim, s)) { notes.push("The full run is slow; shorter runs were checked."); break; } moved = look(sim, "", 0.04).print !== still || moved; if (sim.done) break; }
		if (!moved && (spec.step || spec.rates)) { const still = sim.frozen(); add(`The picture does not change while it plays. rates(c) or step(c) must change c.s, and draw(c) must use it.${still.length ? ` rates(c) gives no rate for ${still.join(", ")}, so ${still.length > 1 ? "they stay" : "it stays"} the same. A position or angle needs its speed as its rate, for example angle: c.s.w.` : ""}`); }
	});
	report.animated = sim.animated;
	if (works) {
		for (const c of spec.controls) {
			if (now() - began > budget) { notes.push("Some controls were not checked, because the simulation is slow."); break; }
			const values: Value[] = c.type === "range" ? [c.min, c.max] : c.type === "toggle" ? [false, true] : c.type === "choice" ? c.options.slice(0, 6).map((o) => o.value) : [];
			const prints = new Set<string>(); let clean = true;
			if (c.type === "button") { attempt(`"${c.label}" pressed`, () => { const x = make(); beat(); x.press(c); look(x); run(x, 0.5, 400); look(x); }); continue; }
			for (const v of values) clean = attempt(`"${c.label}" at ${v}`, () => { const x = make(); beat(); x.set(c.id, v); x.reset(); const where = ` with "${c.label}" at ${v}`; let print = look(x, where).print; for (const s of [0.4, 1.2]) { run(x, s, 400); print += look(x, where).print; } prints.add(print); }) && clean;
			if (clean && prints.size < 2 && values.length > 1) add(`The control "${c.label}" changes nothing. Use c.p.${c.id} in setup, step, draw or a readout, or remove it.`);
		}
		for (const [name, items] of [["preset", spec.presets.map((x) => ({ label: x.name, set: x.set }))], ["step", spec.steps.map((x, i) => ({ label: String(i + 1), set: x.set }))]] as const) for (const item of items) attempt(`${name} "${item.label}"`, () => { const x = make(); for (const [k, v] of Object.entries(item.set)) x.set(k, v); x.reset(); look(x); });
		for (const d of spec.drags) attempt(`"${d.label}" dragged`, () => { const x = make(); const b = x.bounds(); for (const f of [0.2, 0.5, 0.8]) { beat(); x.drag(d, b.x[0]! + (b.x[1]! - b.x[0]!) * f, b.y[0]! + (b.y[1]! - b.y[0]!) * f); look(x); } });
	}
	if (works && outside) {
		const b = sim.bounds(); const nice = (from: Vec, drawn: Vec): Vec => { const m = (Math.max(from[1]!, drawn[1]!) - Math.min(from[0]!, drawn[0]!)) * 0.05; return [drawn[0]! < from[0]! ? drawn[0]! - m : from[0]!, drawn[1]! > from[1]! ? drawn[1]! + m : from[1]!].map((n) => Number(n.toPrecision(3))); };
		const want = { x: nice(b.x, seen.x), y: nice(b.y, seen.y) };
		const grows = Math.max((want.x[1]! - want.x[0]!) / (b.x[1]! - b.x[0]!), (want.y[1]! - want.y[0]!) / (b.y[1]! - b.y[0]!));
		// A view that is somewhat too small is widened for the author; anything wilder is a mistake to fix.
		if (grows <= 8) { report.fit = want; notes.push("The view was widened to keep everything in the picture."); } else add(`The drawing leaves the picture: ${outside}, while the view shows x ${b.x.map(round).join(" to ")} and y ${b.y.map(round).join(" to ")}. Change view or the formulas.`);
	}
	report.tests.total = spec.tests.length;
	if (works) spec.tests.forEach((test, i) => attempt("", () => {
		const x = make(); for (const [k, v] of Object.entries(test.set)) x.set(k, v); x.reset();
		if (!run(x, test.after, 4000)) { add(`Test ${i + 1} is too slow: ${test.after} s of simulated time did not finish. Use fewer objects or a larger dt.`); return; }
		beat(); x.frame(); let good = true;
		for (const [label, want] of Object.entries(test.expect)) {
			// A tolerance wider than a tenth of the answer would let a wrong formula through.
			const got = x.value(spec.readouts.find((r) => r.label === label)!); const ok = typeof want === "number" ? typeof got === "number" && Math.abs(got - want) <= Math.min(test.within ?? Math.max(Math.abs(want) * 0.02, 1e-6), Math.abs(want) * 0.1 || 0.1) : got === want || String(got) === String(want);
			if (!ok) { good = false; add(`Test ${i + 1} failed: with ${JSON.stringify(test.set)} after ${round(x.t)} s, "${label}" was ${typeof got === "number" ? round(got) : got}, expected ${want}. Work out which one is right, then fix the formula or the test.`); }
		}
		if (good) report.tests.passed++;
	}));
	// Passing without a worked value only proves that a script runs, not that it is right.
	if (options.requireTest && !spec.tests.length) add(`Add a test, so that the science can be checked: tests: [{ set: { control: value }, ${spec.rates || spec.step ? "after: 2, " : ""}expect: { "Readout label": 500 / (18 - 8) } }]. Take the formula from the brief, not from your code, and write the number as arithmetic.${spec.readouts.length ? "" : " First add a readout for the value the brief asks about."}`);
	// A value that should stand still but drifts is only visible later on.
	else if (options.requireTest && (spec.rates || spec.step) && !spec.tests.some((t) => t.after >= 1)) add("Something moves, so add after: 2 to a test, with a value that a formula from the brief gives at that time, such as a period, a total or a position. A value that must not change is a good one.");
	report.ok = problems.length === 0; return report;
}
