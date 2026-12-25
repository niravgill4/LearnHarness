/**
 * Proves a simulation before a learner sees it. Runs without a page, so the
 * same proof works in a browser, on a server and inside the script sandbox.
 */
import { type Bounds, place, type Picture, Sim, type Value } from "./model.ts";
import type { Shape, Vec } from "./shapes.ts";
import { type Camera, crowding, extent, flatCamera, grow, heightFor, isThing, keepsIn, placeWords, roughWidth, standBack, turnedCamera } from "./layout.ts";

export interface SimReport { ok: boolean; problems: string[]; notes: string[]; tests: { passed: number; total: number }; controls: string[]; readouts: string[]; animated: boolean; fit?: { x: Vec; y: Vec } }

/** Called before every author callback batch; the sandbox uses it to restart its loop timer. */
export type Heartbeat = () => void;

const round = (n: number) => Number(n.toPrecision(5));
function fingerprint(shapes: Shape[], values: Value[]): string {
	return JSON.stringify([shapes.map((q) => q.kind === "path" ? [q.pts.map((p) => p.map(round)), q.stroke, q.fill] : q.kind === "disc" ? [q.at.map(round), round(q.r), q.fill, q.stroke] : [q.at.map(round), q.text, q.color]), values.map((v) => typeof v === "number" ? round(v) : v)]);
}

/** A script that takes the arcsine of 1.2 gets NaN far away from that line. Name the line instead. */
function watchMath(tell: (text: string) => void): () => void {
	const native = Math as unknown as Record<string, (n: number) => number>; const kept: Record<string, (n: number) => number> = {};
	const watch = (name: string, bad: (n: number) => boolean, why: string) => { const f = kept[name] = native[name]!; native[name] = (n) => { if (bad(n)) tell(`Math.${name} got ${round(n)}, ${why}, so the result is not a number${place(new Error())}. Test for that case first and draw or return what happens then.`); return f(n); }; };
	watch("asin", (n) => Math.abs(n) > 1, "outside -1 to 1"); watch("acos", (n) => Math.abs(n) > 1, "outside -1 to 1"); watch("sqrt", (n) => n < 0, "below 0"); watch("log", (n) => n < 0, "below 0");
	return () => { Object.assign(native, kept); };
}

/** The two sizes a drawing is judged at: a lesson on a computer and one on a phone. */
const WIDTHS = [600, 350];
/** Smaller than this and nobody can tell what a thing is. */
const TOO_SMALL = 13;

/** Looks at every frame the way a learner does: can the words be read and the things be recognized? */
class Reader {
	private readonly clutter = new Map<string, { times: number; start: boolean; where: string }>(); private readonly things = new Map<string, { size: number; at: Vec; unit: number }>(); private readonly used: (Bounds | null)[] = []; private readonly free = new Set<number>();
	/** The worst case of each mistake. One line for each is enough to fix them all. */
	private readonly worst = new Map<string, { amount: number; text: string }>();
	private say(kind: string, amount: number, text: string): void { if (amount > (this.worst.get(kind)?.amount ?? 0)) this.worst.set(kind, { amount, text }); }
	get problems(): string[] { return [...this.worst.values()].map((x) => x.text); }
	look(sim: Sim, pic: Picture, index: number, shapes: Shape[], where: string, start: boolean): void {
		const name = pic.title ? ` in "${pic.title}"` : ""; const b = sim.bounds(pic); const fixed = sim.fixed(pic); const shown = fixed ? standBack(b, grow(b, keepsIn(shapes, b))) : b;
		const words = shapes.filter((q) => q.kind === "text" && !q.icon); const notes = new Set(words.filter((q) => q.kind === "text" && q.note).map((q) => q.kind === "text" && q.text)); const labels = words.length - words.filter((q) => q.kind === "text" && q.note).length;
		if (labels > 14) this.say(`labels${index}`, labels, `There are ${labels} labels in the picture${name}${where}. Nobody reads that many. Keep the 8 that name the important things, and show numbers as readouts.`);
		if (notes.size > 4) this.say(`notes${index}`, notes.size, `There are ${notes.size} sentences under the picture${name}${where}. Keep the 2 that matter at this moment, and move the rest to about, steps or assumptions.`);
		for (const q of words) if (q.kind === "text" && q.near && q.text.length > 36) this.say(q.text, 1, `The label ${JSON.stringify(q.text)} is too long. A label names a thing in one to four words. Put the sentence in c.note("...").`);
		const seen = new Set<string>();
		for (const W of WIDTHS) {
			const H = heightFor(pic.view, pic.three, b, W, !index); const cam: Camera = pic.three ? turnedCamera(shown, W, H, -0.65, 0.42) : flatCamera(typeof pic.view === "object" ? pic.view : {}, shown, W, H);
			for (const text of crowding(placeWords(shapes, cam, roughWidth))) seen.add(text.replace(/\d[\d.,]*/g, "#") + "\0" + text + name);
			if (W === WIDTHS[0] && !pic.three) this.sizes(shapes, cam, index);
		}
		for (const entry of seen) { const [key, text] = entry.split("\0") as [string, string]; const old = this.clutter.get(key + index); if (old) { old.times++; old.start ||= start; } else this.clutter.set(key + index, { times: 1, start, where: `${text}${where}` }); }
		if (fixed) { let all = this.used[index] ?? null; for (const q of shapes) { if (q.kind === "path" && q.free) this.free.add(index); if (q.kind !== "text" || !q.note) { const e = extent(q); all = all ? grow(all, e) : e; } } this.used[index] = all; }
	}
	/** Shapes that touch make one thing: a car is not its wheels. */
	private sizes(shapes: Shape[], cam: Camera, index: number): void {
		const solid = shapes.filter((q) => (q.kind === "disc" && !q.px && q.fill) || (q.kind === "path" && q.closed && q.fill && q.shade === undefined)).slice(0, 150);
		const boxes = solid.map((q) => { const e = extent(q); const a = cam.map([e.x[0]!, e.y[1]!]), c = cam.map([e.x[1]!, e.y[0]!]); return { l: a[0], t: a[1], r: c[0], b: c[1], at: [(e.x[0]! + e.x[1]!) / 2, (e.y[0]! + e.y[1]!) / 2] }; });
		for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) { const a = boxes[i]!, b = boxes[j]!; if (a.l <= b.r + 3 && b.l <= a.r + 3 && a.t <= b.b + 3 && b.t <= a.b + 3) { b.l = Math.min(a.l, b.l); b.t = Math.min(a.t, b.t); b.r = Math.max(a.r, b.r); b.b = Math.max(a.b, b.b); boxes.splice(i, 1); i--; break; } }
		// Many small discs are particles, which are meant to be small.
		if (boxes.length > 8) return; boxes.forEach((x, n) => { const size = Math.max(x.r - x.l, x.b - x.t); if (size < 0.5) return; const key = `${index}/${n}/${boxes.length}`; const old = this.things.get(key); if (!old || size > old.size) this.things.set(key, { size, at: x.at, unit: size / 22 }); });
	}
	/** What to tell the author at the end, and the range to show when the drawing is lost in a much larger one. */
	verdict(sim: Sim): { x: Vec; y: Vec } | undefined {
		const found = [...this.clutter.values()].filter((c) => c.start || c.times >= 3); for (const c of found.slice(0, 3)) this.say(c.where, 1, `Hard to read: ${c.where}. Remove one, shorten it, or draw them further apart. Numbers belong in readouts, sentences in c.note("..."), and a second picture in pictures.`);
		const b = sim.bounds(), all = this.used[0]; let fit: { x: Vec; y: Vec } | undefined; let zoom = 1;
		if (all && !this.free.has(0) && sim.main.view.equal !== false) {
			const part = [all.x, all.y].map((r, i) => (r[1]! - r[0]!) / ([b.x, b.y][i]![1]! - [b.x, b.y][i]![0]!));
			if (Math.max(...part) < 0.55 && Math.max(...part) > 0) { const room = (r: Vec): Vec => { const m = Math.max((all.x[1]! - all.x[0]!), (all.y[1]! - all.y[0]!)) * 0.14; return [r[0]! - m, r[1]! + m].map((n) => Number(n.toPrecision(3))); }; fit = { x: room(all.x), y: room(all.y) }; zoom = Math.min((b.x[1]! - b.x[0]!) / (fit.x[1]! - fit.x[0]!), (b.y[1]! - b.y[0]!) / (fit.y[1]! - fit.y[0]!)); }
		}
		const tiny = [...this.things.values()].filter((t) => t.size * zoom < TOO_SMALL).sort((a, c) => a.size - c.size)[0];
		if (tiny) this.say("tiny", 1, `The shape at [${tiny.at.map(round).join(", ")}] is only ${Math.max(1, Math.round(tiny.size * zoom))} pixels wide in a picture of ${WIDTHS[0]} pixels, too small to recognize. Make it about ${Number((22 / (tiny.size * zoom)).toPrecision(2))} times larger, use c.icon or c.dot, which have a fixed size, or show a smaller range in view.`);
		return fit;
	}
}

export function checkSim(raw: unknown, options: Parameters<typeof prove>[1] = {}): SimReport {
	const slips = new Set<string>(); const restore = watchMath((text) => { if (slips.size < 2) slips.add(text); });
	try { return prove(raw, options, slips); } finally { restore(); }
}

function prove(raw: unknown, options: { requireTest?: boolean; beat?: Heartbeat; now?: () => number; budgetMs?: number }, slips: Set<string>): SimReport {
	const problems: string[] = [], notes: string[] = []; const beat = options.beat ?? (() => {}); const now = options.now ?? (() => Date.now()); const budget = options.budgetMs ?? 6000; const began = now();
	const report: SimReport = { ok: false, problems, notes, tests: { passed: 0, total: 0 }, controls: [], readouts: [], animated: false };
	const add = (text: string) => { if (!problems.includes(text) && problems.length < 8) problems.push(text); };
	// "NaN" alone sends a small model in circles. The name that was missing tells it what to fix.
	const misses = new Set<string>();
	const attempt = (where: string, f: () => void) => {
		misses.clear(); slips.clear();
		try { f(); return true; } catch (e) {
			const text = e instanceof Error ? e.message : String(e); if (/NaN|not a finite|no finite/.test(text)) for (const line of slips) add(line);
			for (const line of text.split("\n")) add(`${where ? `With ${where}: ` : ""}${line}`); for (const line of misses) add(line); return false;
		}
	};
	const reader = new Reader(); let lost = "";
	/** Things that end up so far away that the camera can't include them. */
	const follow = (sim: Sim, shapes: Shape[], where: string) => {
		const pic = sim.main; if (lost || !sim.fixed(pic)) return; const b = sim.bounds(pic); const things = shapes.filter((q) => isThing(q, b)); if (!things.length) return;
		const wx = b.x[1]! - b.x[0]!, wy = b.y[1]! - b.y[0]!; const away = (q: Shape) => { const e = extent(q); return Math.max((b.x[0]! - e.x[0]!) / wx, (e.x[1]! - b.x[1]!) / wx, (b.y[0]! - e.y[0]!) / wy, (e.y[1]! - b.y[1]!) / wy); };
		const far = things.filter((q) => away(q) > 1.5); const worst = far.sort((x, y) => away(y) - away(x))[0]; if (!worst || (far.length < things.length && away(worst) < 7)) return;
		lost = `The drawing leaves the picture: a ${worst.kind === "disc" ? "circle" : "line"} is at [${(worst.kind === "path" ? worst.pts[0]! : worst.at).map(round).join(", ")}]${where}, while the view shows x ${b.x.map(round).join(" to ")} and y ${b.y.map(round).join(" to ")}. Change view to hold the largest values, or correct the formulas.`;
	};
	const make = () => { beat(); return new Sim(raw, misses); };
	/** Advance to a time. False when the time budget ran out first. */
	const run = (sim: Sim, seconds: number, limit = 1500) => { const start = now(); const end = sim.t + seconds; while (sim.t < end - sim.spec.dt / 2 && !sim.done) { beat(); sim.tick(); if (now() - start > limit) return false; } return true; };
	const look = (sim: Sim, where = "", start = false) => {
		const wrong: string[] = []; const part = <T>(f: () => T): T | undefined => { beat(); try { return f(); } catch (e) { wrong.push(e instanceof Error ? e.message : String(e)); return undefined; } };
		const shapes: Shape[] = []; sim.spec.pictures.forEach((pic, i) => part(() => { const drawn = sim.frame(pic); if (i && !drawn.length && start) throw new Error(`The picture "${pic.title}" is empty: its draw(c) drew nothing.`); beat(); if (!i) follow(sim, drawn, where); reader.look(sim, pic, i, drawn, where, start); shapes.push(...drawn); }));
		part(() => sim.tone());
		const values = sim.spec.readouts.map((r) => part(() => { const v = sim.value(r); if (v === undefined || v === null || (typeof v === "number" && Number.isNaN(v))) throw new Error(`readout "${r.label}" returned ${v}`); return v; }) as Value);
		for (const g of sim.spec.graphs) part(() => { beat(); if (g.curve) { const x = sim.resolve(g.x, "graph x") ?? [0, 10]; for (let i = 0; i < g.series.length; i++) { let any = false; for (let k = 0; k <= 20; k++) any = Number.isFinite(sim.sample(g, i, x[0]! + (x[1]! - x[0]!) * k / 20)) || any; if (!any) throw new Error(`graph "${g.title}": "${g.series[i]!.name}" has no finite values`); } } else for (let i = 0; i < g.series.length; i++) if (Number.isNaN(sim.sample(g, i))) throw new Error(`graph "${g.title}": "${g.series[i]!.name}" returned NaN`); });
		for (const d of sim.spec.drags) part(() => sim.handle(d));
		if (wrong.length) throw new Error(wrong.join("\n"));
		return { shapes, print: fingerprint(shapes, values) + (sim.spec.graphs.filter((g) => g.curve).map((g) => { const x = sim.resolve(g.x, "graph x") ?? [0, 10]; return g.series.map((_, i) => [0.23, 0.51, 0.87].map((f) => sim.sample(g, i, x[0]! + (x[1]! - x[0]!) * f))); })).join("|") };
	};
	let first: Sim | undefined;
	if (!attempt("", () => { first = make(); })) return report;
	const sim = first!; const { spec } = sim; report.controls = spec.controls.map((c) => c.label); report.readouts = spec.readouts.map((r) => r.label);
	let still = "", idle: string[] = [];
	const works = attempt("", () => {
		const start = look(sim, "", true); still = start.print;
		const inside = (q: Shape) => { const b = sim.bounds(); const mx = (b.x[1]! - b.x[0]!) * 0.02, my = (b.y[1]! - b.y[0]!) * 0.02; const pts = q.kind === "path" ? q.pts : [q.at]; const lo = [0, 1].map((i) => Math.min(...pts.map((p) => p[i]!)) - (q.kind === "disc" && !q.px ? q.r : 0)), hi = [0, 1].map((i) => Math.max(...pts.map((p) => p[i]!)) + (q.kind === "disc" && !q.px ? q.r : 0)); return hi[0]! >= b.x[0]! - mx && lo[0]! <= b.x[1]! + mx && hi[1]! >= b.y[0]! - my && lo[1]! <= b.y[1]! + my; };
		if (spec.pictures[0]!.draw) {
			if (!start.shapes.length) add("draw(c) drew nothing at the start. Call c.line, c.circle, c.curve and so on.");
			else if (!start.shapes.some(inside)) { const p = start.shapes[0]!; const at = p.kind === "path" ? p.pts[0]! : p.at; const b = sim.bounds(); add(`Nothing is visible: the first shape is at [${at.map(round).join(", ")}], but the view shows x ${b.x.map(round).join(" to ")} and y ${b.y.map(round).join(" to ")}. Draw in view units, not pixels, or change view.`); }
		}
		let moved = false; idle = sim.idle();
		for (const s of [0.5, 0.5, 1, 3]) { if (!run(sim, s)) { notes.push("The full run is slow; shorter runs were checked."); break; } moved = look(sim).print !== still || moved; const now = sim.idle(); idle = idle.filter((k) => now.includes(k)); if (sim.done) break; }
		if (!moved && (spec.step || spec.rates)) { const still = sim.frozen(); add(`The picture does not change while it plays. rates(c) or step(c) must change c.s, and draw(c) must use it.${still.length ? ` rates(c) gives no rate for ${still.join(", ")}, so ${still.length > 1 ? "they stay" : "it stays"} the same. A position or angle needs its speed as its rate, for example angle: c.s.w.` : ""}`); }
	});
	report.animated = sim.animated;
	if (works) {
		for (const c of spec.controls) {
			if (now() - began > budget) { notes.push("Some controls were not checked, because the simulation is slow."); break; }
			const values: Value[] = c.type === "range" ? [c.min, c.max] : c.type === "toggle" ? [false, true] : c.type === "choice" ? c.options.slice(0, 6).map((o) => o.value) : [];
			const prints = new Set<string>(); let clean = true;
			if (c.type === "button") { attempt(`"${c.label}" pressed`, () => { const x = make(); beat(); x.press(c); look(x); run(x, 0.5, 400); look(x); }); continue; }
			for (const v of values) clean = attempt(`"${c.label}" at ${v}`, () => { const x = make(); beat(); x.shows(c); x.set(c.id, v); x.reset(); const where = ` with "${c.label}" at ${v}`; let print = look(x, where).print; for (const s of [0.4, 1.2]) { run(x, s, 400); print += look(x, where).print; } prints.add(print); }) && clean;
			// It may belong to one of several views: try it with the other switches and choices.
			const changesIn = () => spec.controls.some((o) => o !== c && (o.type === "choice" || o.type === "toggle") && (o.type === "toggle" ? [false, true] : o.options.slice(0, 6).map((x) => x.value)).some((with_) => { const seen = new Set(values.map((v) => { const x = make(); x.set(o.id, with_); x.set(c.id, v); x.reset(); return look(x, ` with "${o.label}" at ${with_}`).print; })); return seen.size > 1; }));
			let elsewhere = false; if (clean && prints.size < 2 && values.length > 1 && attempt("", () => { elsewhere = changesIn(); }) && !elsewhere) add(`The control "${c.label}" changes nothing. Use c.p.${c.id} in setup, step, draw or a readout, or remove it. If the lesson is that it makes no difference, say so in a c.note that depends on it.`);
		}
		for (const [name, items] of [["preset", spec.presets.map((x) => ({ label: x.name, set: x.set }))], ["step", spec.steps.map((x, i) => ({ label: String(i + 1), set: x.set }))]] as const) for (const item of items) attempt(`${name} "${item.label}"`, () => { const x = make(); for (const [k, v] of Object.entries(item.set)) x.set(k, v); x.reset(); look(x); });
		for (const d of spec.drags) attempt(`"${d.label}" dragged`, () => { const x = make(); const b = x.bounds(); for (const f of [0.2, 0.5, 0.8]) { beat(); x.drag(d, b.x[0]! + (b.x[1]! - b.x[0]!) * f, b.y[0]! + (b.y[1]! - b.y[0]!) * f); look(x); } });
	}
	if (works) {
		if (lost) add(`${lost}${idle.length ? ` rates(c) gives 0 for ${idle.join(" and ")} the whole time, so ${idle.length > 1 ? "they never change" : "it never changes"} and whatever follows from ${idle.length > 1 ? "them" : "it"} runs away. Give ${idle.length > 1 ? "them" : "it"} the law from the brief.` : ""}`);
		const fit = reader.verdict(sim); if (fit) { report.fit = fit; notes.push("The view was narrowed to the drawing."); } for (const text of reader.problems) add(text);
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
