/**
 * The simulation itself, without a page: it reads the author's description,
 * keeps the state and advances time in fixed steps. Mistakes that AI authors
 * commonly make are either repaired here or reported with the exact fix.
 */
import { createPen, type Pen, type Shape, type Vec } from "./shapes.ts";
import { grow, keepsIn } from "./layout.ts";

export type Value = number | boolean | string;
export interface Control { id: string; label: string; unit: string; type: "range" | "toggle" | "choice" | "button"; value: Value; min: number; max: number; step: number; options: { value: Value; label: string }[]; press?: (c: Ctx) => void; /** Shown only while this is true. */ when?: Fn }
export interface Ctx extends Pen { p: Record<string, any>; s: any; t: number; dt: number; random: () => number; [key: string]: any }
type Fn = (c: Ctx, ...rest: any[]) => any;
export interface Graph { title: string; xLabel: string; yLabel: string; series: { name: string; color: string; f: Fn }[]; curve: boolean; x?: any; y?: any; marker?: Fn; seconds: number }
export interface Readout { label: string; unit: string; f: Fn; digits?: number }
export interface Step { title: string; say: string; set: Record<string, Value>; play?: boolean; restart?: boolean }
export interface Test { set: Record<string, Value>; after: number; expect: Record<string, number | string | boolean>; within?: number }
export interface Drag { when?: Fn; at: Fn; move: (c: Ctx, x: number, y: number) => void; label: string; color: string }
/** One picture on the page. The first is the simulation, the others look at it in another way. */
export interface Picture { title: string; view: any; three: boolean; draw?: Fn }
/** A question the learner answers before watching. */
export interface Ask { question: string; options: string[]; answer: number; say: string }
export interface Spec {
	about: string; assumptions: string; pictures: Picture[]; asks: Ask[]; sound?: Fn; controls: Control[]; presets: { name: string; set: Record<string, Value> }[];
	setup?: Fn; rates?: Fn; step?: Fn; readouts: Readout[]; graphs: Graph[]; steps: Step[]; tests: Test[]; drags: Drag[];
	until?: Fn; duration?: number; dt: number; autoplay: boolean; speed: number;
}

export const SERIES = ["blue", "orange", "teal", "yellow", "pink", "green", "purple", "red"];
const list = (v: any): any[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.entries(v).map(([id, x]) => (x && typeof x === "object" && !Array.isArray(x) ? { id, ...x } : { id, bare: x })) : []);
const words = (id: string) => { if (/\s/.test(id)) return id; const s = String(id).replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };
/** "Range (m)" becomes a label and a unit. */
const withUnit = (label: string, unit?: unknown): [string, string] => { const m = /^(.*\S)\s+[([]([^()[\]]{1,12})[)\]]$/.exec(label); return typeof unit === "string" ? [label, unit] : m ? [m[1]!, m[2]!] : [label, ""]; };
/** Where in the author's script an error came from. The sandbox turns the mark into the line itself. */
export const place = (e: unknown) => { const n = /simulation\.js:(\d+)/.exec(String((e as Error)?.stack ?? ""))?.[1]; return n ? `@@${n}@@` : ""; };
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const niceStep = (min: number, max: number) => { const raw = (max - min) / 100; const base = 10 ** Math.floor(Math.log10(raw)); return Number((base * [1, 2, 5, 10].find((m) => base * m >= raw * 0.999)!).toPrecision(6)); };
const fnOr = (name: string, v: unknown): Fn | undefined => { if (v === undefined || v === null) return undefined; if (typeof v !== "function") throw new Error(`${name} must be a function, for example ${name}(c) { ... }`); return v as Fn; };

function control(raw: any): Control {
	const id = String(raw.id ?? raw.key ?? raw.name ?? raw.label ?? "");
	if (!id) throw new Error("Every control needs a name: controls: { mass: { label: \"Mass\", min: 1, max: 10, value: 2 } }");
	if (raw.bare !== undefined) { const b = raw.bare; raw = Array.isArray(b) && b.length >= 2 && b.every(finite) ? { min: b[0], max: b[1], value: b[2] } : Array.isArray(b) ? { options: b } : { value: b }; }
	const [label, unit] = withUnit(String(raw.label ?? words(id)), raw.unit ?? raw.units);
	const base = { id, label, unit, when: fnOr("when", raw.when), min: 0, max: 1, step: 1, options: [] as Control["options"] };
	const press = raw.press ?? raw.onClick ?? raw.action;
	if (typeof press === "function") return { ...base, type: "button", value: false, press };
	const given = raw.value ?? raw.default ?? raw.initial ?? raw.defaultValue;
	const options = raw.options ?? raw.choices;
	if (options) {
		const opts = (Array.isArray(options) ? options : Object.entries(options).map(([value, l]) => ({ value, label: l }))).map((o: any) => o && typeof o === "object" ? { value: o.value ?? o.id ?? o.label, label: String(o.label ?? o.name ?? o.value) } : { value: o as Value, label: String(o) });
		if (!opts.length) throw new Error(`Control "${id}" has an empty options list`);
		return { ...base, type: "choice", options: opts, value: opts.find((o) => o.value === given)?.value ?? opts[0]!.value };
	}
	if (typeof given === "boolean" || raw.type === "checkbox" || raw.type === "toggle") return { ...base, type: "toggle", value: !!given };
	const min = Number(raw.min ?? (finite(given) ? Math.min(0, given) : 0)), max = Number(raw.max ?? (finite(given) && given > 0 ? given * 2 : NaN));
	if (!finite(min) || !finite(max) || max <= min) throw new Error(`Control "${id}" needs min and max numbers with max above min, got min ${raw.min} and max ${raw.max}`);
	const value = finite(Number(given)) && given !== undefined ? Math.min(max, Math.max(min, Number(given))) : (min + max) / 2;
	const step = Number(raw.step);
	return { ...base, type: "range", min, max, step: finite(step) && step > 0 && step <= max - min ? step : niceStep(min, max), value };
}

/** Some authors paste the whole brief here. Keep the first sentences that fit. */
const brief = (text: string) => { let out = ""; for (const part of text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?](?=\S)|$)/g) ?? []) { if (out && (out + part).length > 160) break; out += part; } return out.trim(); };
const KNOWN = new Set(["title", "about", "description", "assumptions", "view", "controls", "parameters", "params", "presets", "setup", "init", "rates", "step", "update", "draw", "render", "readouts", "outputs", "graphs", "graph", "charts", "steps", "guide", "tests", "checks", "drag", "drags", "until", "duration", "dt", "autoplay", "speed", "notes", "ask", "asks", "quiz", "sound", "pictures", "panels"]);
const LISTED = "about, assumptions, view, controls, presets, setup, rates, step, draw, readouts, graphs, pictures, ask, steps, drag, sound, until, duration, dt, speed, autoplay, tests";

function ask(raw: any, i: number): Ask {
	const where = `Question ${i + 1}`; const question = String(raw?.question ?? raw?.ask ?? "").trim(); const options = (Array.isArray(raw?.options) ? raw.options : []).map((o: any) => String(o?.label ?? o)) as string[];
	if (!question || options.length < 2) throw new Error(`${where} needs a question and at least two options: ask: { question: "Which swings faster?", options: ["The short one", "The long one"], answer: "The short one", say: "Why, in one sentence." }`);
	const answer = typeof raw.answer === "number" ? raw.answer : options.findIndex((o) => o.toLowerCase() === String(raw.answer ?? "").trim().toLowerCase());
	if (!options[answer]) throw new Error(`${where}: answer must be one of its options: ${options.map((o) => JSON.stringify(o)).join(", ")}`);
	return { question, options: options.slice(0, 5), answer, say: String(raw.say ?? raw.explanation ?? raw.because ?? "") };
}

export function readSpec(raw: any): Spec {
	if (!raw || typeof raw !== "object") throw new Error("sim() needs one object: sim({ controls: {...}, draw(c) {...} })");
	// Options of the view, written one level too high.
	const stray = ["axes", "equal", "grid", "xLabel", "yLabel", "zLabel"].filter((k) => k in raw);
	if (stray.length && typeof raw.view !== "function") { raw = { ...raw, view: { ...Object.fromEntries(stray.map((k) => [k, raw[k]])), ...raw.view } }; for (const k of stray) delete raw[k]; }
	const unknown = Object.keys(raw).filter((k) => !KNOWN.has(k));
	if (unknown.length) throw new Error(`Unknown field ${unknown.map((k) => `"${k}"`).join(", ")} in sim({...}). Allowed: ${LISTED}. Put shared constants and helper functions above the sim() call.`);
	const controls = list(raw.controls ?? raw.parameters ?? raw.params).map(control);
	const ids = new Set(controls.map((c) => c.id));
	const settings = (where: string, set: any): Record<string, Value> => {
		const out: Record<string, Value> = {};
		for (const [k, v] of Object.entries(set ?? {})) {
			const c = controls.find((x) => x.id === k || x.label.toLowerCase() === k.toLowerCase());
			if (!c) throw new Error(`${where} sets "${k}", but there is no control with that name. Controls: ${[...ids].join(", ") || "none"}`);
			out[c.id] = v as Value;
		}
		return out;
	};
	const readouts = list(raw.readouts ?? raw.outputs).map((r): Readout => {
		const f = r.bare ?? r.value ?? r.get ?? r.f; const [label, unit] = withUnit(String(r.label ?? r.name ?? words(r.id)), r.unit ?? r.units);
		if (typeof f !== "function") throw new Error(`Readout "${label}" must be a function: readouts: { "${label}": (c) => c.s.x }`);
		return { label, unit, f, digits: finite(r.digits) ? r.digits : undefined };
	});
	const rawGraphs = raw.graphs ?? raw.graph ?? raw.charts;
	const graphs = (Array.isArray(rawGraphs) ? rawGraphs : rawGraphs ? (rawGraphs.lines || rawGraphs.curves || rawGraphs.curve ? [rawGraphs] : list(rawGraphs)) : []).map((g: any, i: number): Graph => {
		const curve = !!(g.curves ?? g.curve); let lines = g.curves ?? g.curve ?? g.lines ?? g.series ?? g.bare;
		if (typeof lines === "function") lines = { [String(g.yLabel ?? g.title ?? g.id ?? "Value")]: lines };
		const series = list(lines).map((l, j) => ({ name: String(l.label ?? l.name ?? l.id), color: l.color ?? SERIES[j % SERIES.length]!, f: l.bare ?? l.value ?? l.y ?? l.f }));
		if (!series.length || series.some((s) => typeof s.f !== "function")) throw new Error(`Graph ${i + 1} needs lines (values over time) or curves (functions of x): { title: "Height", lines: { "Height (m)": (c) => c.s.y } }`);
		return { title: String(g.title ?? g.id ?? series[0]!.name), xLabel: String(g.xLabel ?? (curve ? "x" : "Time (s)")), yLabel: String(g.yLabel ?? ""), series: series.slice(0, 8), curve, x: g.x, y: g.y, marker: fnOr("marker", g.marker), seconds: finite(g.seconds) ? g.seconds : 12 };
	});
	const steps = (raw.steps ?? raw.guide ?? []).map((s: any, i: number): Step => typeof s === "string" ? { title: "", say: s, set: {} } : { title: String(s.title ?? ""), say: String(s.say ?? s.text ?? s.body ?? ""), set: settings(`Step ${i + 1}`, s.set), play: s.play, restart: s.restart });
	const tests = (raw.tests ?? raw.checks ?? []).map((t: any, i: number): Test => {
		if (!t || typeof t.expect !== "object") throw new Error(`Test ${i + 1} needs expect: { set: { angle: 45 }, after: 2, expect: { "Range": 40.8 }, within: 0.5 }`);
		const expect: Test["expect"] = {};
		if (!Object.keys(t.expect).length) throw new Error(`Test ${i + 1} expects nothing: expect: { "Readout label": number }`);
		for (const [k, v] of Object.entries(t.expect)) {
			const r = readouts.find((x) => x.label.toLowerCase() === withUnit(k)[0].toLowerCase());
			if (!r) throw new Error(`Test ${i + 1} expects "${k}", but there is no readout with that name. Readouts: ${readouts.map((x) => x.label).join(", ") || "none"}`);
			expect[r.label] = v as number;
		}
		return { set: settings(`Test ${i + 1}`, t.set), after: Math.max(0, Number(t.after ?? 0)), expect, within: finite(t.within) ? Math.abs(t.within) : undefined };
	});
	const drags = (Array.isArray(raw.drag ?? raw.drags) ? raw.drag ?? raw.drags : raw.drag ?? raw.drags ? [raw.drag ?? raw.drags] : []).map((d: any): Drag => {
		if (typeof d?.at !== "function" || typeof d?.move !== "function") throw new Error("Each drag needs at and move: { label: \"Bob\", at: (c) => [c.s.x, c.s.y], move(c, x, y) { c.p.angle = Math.atan2(y, x) } }");
		return { at: d.at, move: d.move, when: fnOr("when", d.when), label: String(d.label ?? "Handle"), color: d.color ?? "orange" };
	});
	const draw = fnOr("draw", raw.draw ?? raw.render);
	if (!draw && !graphs.length) throw new Error("sim({...}) needs a draw(c) function");
	const picture = (title: string, view: any, f?: Fn): Picture => ({ title, view: view ?? {}, three: !!view && typeof view === "object" && !!view.z, draw: f });
	const more = list(raw.pictures ?? raw.panels).map((x, i): Picture => { if (typeof x.draw !== "function") throw new Error(`Picture ${i + 1} needs its own view and draw(c): pictures: [{ title: "Side view", view: { x: [0, 10], y: [0, 5] }, draw(c) { ... } }]`); return picture(String(x.title ?? x.label ?? words(x.id)), x.view, x.draw); });
	const questions = raw.ask ?? raw.asks ?? raw.quiz;
	return {
		about: brief(String(raw.about ?? raw.description ?? "")), assumptions: String(raw.assumptions ?? raw.notes ?? ""), pictures: [picture("", raw.view, draw), ...more.slice(0, 3)],
		asks: (Array.isArray(questions) ? questions : questions ? [questions] : []).map(ask), sound: fnOr("sound", raw.sound),
		controls, presets: list(raw.presets).filter((x) => x.bare === undefined).map((x, i) => ({ name: String(x.name ?? x.label ?? x.id), set: settings(`Preset ${i + 1}`, x.set ?? Object.fromEntries(Object.entries(x).filter(([k]) => !["id", "name", "label"].includes(k)))) })),
		setup: fnOr("setup", raw.setup ?? raw.init), rates: fnOr("rates", raw.rates), step: fnOr("step", raw.step ?? raw.update), readouts, graphs, steps, tests, drags,
		until: fnOr("until", raw.until), duration: finite(raw.duration) && raw.duration > 0 ? raw.duration : undefined,
		dt: finite(raw.dt) && raw.dt > 0 ? Math.min(raw.dt, 0.1) : 1 / 120, autoplay: raw.autoplay !== false, speed: finite(raw.speed) && raw.speed > 0 ? raw.speed : 1,
	};
}

/**
 * Values a script shares between its functions: sim.shared({ g: (c) => c.p.gravity }).
 * The builder adds this when a script declares a constant inside one function and
 * uses it in another. Each name reads the simulation that is running now.
 */
const shared = new Map<string, Fn>();
let owner: Sim | undefined;
export function share(values: Record<string, Fn>): void {
	for (const [name, f] of Object.entries(values)) shared.set(name, f);
	owner = undefined;
}
function lend(sim: Sim, ctx: Ctx): void {
	if (owner === sim) return;
	owner = sim;
	for (const [name, f] of shared) Object.defineProperty(globalThis, name, { configurable: true, get: () => f(ctx) });
}

const randomFrom = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let r = Math.imul(seed ^ (seed >>> 15), 1 | seed); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };

export interface Bounds { x: Vec; y: Vec; z?: Vec }

export class Sim {
	readonly spec: Spec;
	readonly p: Record<string, any> = {};
	s: any = {};
	t = 0;
	done = false;
	seed = 1;
	/** Learned by watching which fields the author's functions read. */
	readsTime = false;
	usesRandom = false;
	readonly startsFrom = new Set<string>();
	readonly trails = new Map<string, { t: number; p: Vec }[]>();
	private shapes: Shape[] = [];
	private rng = randomFrom(1);
	private range: Bounds = { x: [-1, 1], y: [-1, 1] };
	private readonly auto = new Map<Picture, Bounds>();
	private readonly ctx: Ctx;
	private inSetup = false;
	private faults: string[] = [];
	private seenState?: { raw: any; proxy: any };

	/** `misses` collects names the author read that do not exist, with the name that was probably meant. */
	constructor(raw: unknown, private readonly misses?: Set<string>) {
		this.spec = readSpec(raw);
		for (const c of this.spec.controls) if (c.type !== "button") this.p[c.id] = c.value;
		const self = this;
		const watched = new Proxy(this.p, {
			get(target, key) { if (typeof key !== "string") return undefined; if (key in target) { if (self.inSetup) self.startsFrom.add(key); return target[key]; } if (Object.hasOwn(self.s, key)) return self.s[key]; self.missed("c.p", key); return undefined; },
			set(target, key, value) { const c = self.spec.controls.find((x) => x.id === key); if (!c) throw new Error(`c.p.${String(key)} is not a control. Keep changing values in c.s.`); target[c.id] = self.fit(c, value); return true; },
		});
		// The shape list is swapped per frame, so the pen writes through a stable proxy array.
		const sink = new Proxy([] as Shape[], { get: (_, k) => (k === "length" ? self.shapes.length : k === "push" ? (x: Shape) => self.shapes.push(x) : (self.shapes as any)[k]) });
		const pen = createPen(sink, () => self.range, this.trails, () => self.t);
		const base = Object.create(null, Object.getOwnPropertyDescriptors({
			...(misses ? this.tolerant(pen) : pen), dt: this.spec.dt,
			random: () => { self.usesRandom = true; return self.rng(); },
		})) as Ctx;
		const get = (keys: string[], g: () => unknown, set?: (v: any) => void) => { for (const k of keys) Object.defineProperty(base, k, { get: g, set, enumerable: true, configurable: true }); };
		get(["p", "params", "controls"], () => watched);
		get(["s", "state"], () => self.state(), (v) => { self.s = self.plain(v) ?? {}; });
		get(["t", "time"], () => { self.readsTime = true; return self.t; });
		get(["view"], () => self.range);
		// Authors often write c.length for c.p.length, or c.angle for c.s.angle. Both are clear enough to honor.
		this.ctx = new Proxy(base, { get(target, key) { if (typeof key !== "string") return undefined; if (key in target) { if (self.misses && self.misses.size < 4 && typeof target[key] === "function" && (key in self.p || Object.hasOwn(self.s, key))) self.misses.add(`c.${key} is a drawing function. For the value write c.${key in self.p ? "p" : "s"}.${key}.`); return target[key]; } if (key in self.p) return watched[key]; if (Object.hasOwn(self.s, key)) return self.s[key]; self.missed("c", key); return undefined; } });
		this.reset();
	}

	/** While checking, one bad shape doesn't hide the next: every mistake in draw is reported together. */
	private tolerant(pen: Pen): Pen {
		return Object.fromEntries(Object.entries(pen).map(([name, f]) => [name, (...args: unknown[]) => {
			try { return (f as any)(...args); } catch (e) { const text = `in draw: ${(e as Error).message}${place(e)}`; if (this.faults.length < 5 && !this.faults.includes(text)) this.faults.push(text); }
		}])) as unknown as Pen;
	}
	private missed(where: "c" | "c.p" | "c.s", key: string): void {
		if (!this.misses || this.misses.size > 3 || key === "toJSON" || key === "then") return;
		const meant = where !== "c.p" && key in this.p ? `That is a control: use c.p.${key}.` : `Controls: ${Object.keys(this.p).join(", ") || "none"}. State from setup(c): ${Object.keys(this.s).join(", ") || "none"}.`;
		this.misses.add(`${where}.${key} does not exist. ${meant}`);
	}
	/** While checking, the state reports reads of names it does not have. */
	private state(): any {
		if (!this.misses || !this.s || typeof this.s !== "object" || Array.isArray(this.s)) return this.s;
		if (this.seenState?.raw !== this.s) this.seenState = { raw: this.s, proxy: new Proxy(this.s, { get: (target, key) => { if (typeof key === "string" && !(key in target)) this.missed("c.s", key); return target[key]; } }) };
		return this.seenState!.proxy;
	}
	private plain(v: any): any { return v && v === this.seenState?.proxy ? this.seenState!.raw : v; }
	private fit(c: Control, value: any): Value {
		if (c.type === "range") { const n = Number(value); if (!Number.isFinite(n)) throw new Error(`Control "${c.id}" was set to ${value}`); return Math.min(c.max, Math.max(c.min, n)); }
		if (c.type === "toggle") return !!value;
		const o = c.options.find((x) => x.value === value || x.label === value || String(x.value) === String(value));
		if (!o) throw new Error(`Control "${c.id}" has no option ${JSON.stringify(value)}. Options: ${c.options.map((x) => JSON.stringify(x.value)).join(", ")}`);
		return o.value;
	}
	private call<T>(where: string, f: () => T): T {
		const native = Math.random; Math.random = this.ctx.random;
		if (shared.size) lend(this, this.ctx);
		try { return f(); }
		catch (error) { const e = error as Error; if (e && typeof e === "object" && !(e as any).simWhere) { try { (e as any).simWhere = where; e.message = `in ${where}: ${e.message}${/not defined/.test(e.message) ? ". A const made inside setup, rates or draw exists only there: use c.p or c.s, or define it above the sim() call" : ""}${this.misses ? place(e) : ""}`; } catch { /* frozen error */ } } throw e; }
		finally { Math.random = native; }
	}
	/** Assign a control. True when the run has to start again from setup(). */
	set(id: string, value: any): boolean {
		const c = this.spec.controls.find((x) => x.id === id); if (!c) return false;
		const next = this.fit(c, value); if (this.p[id] === next) return false;
		this.p[id] = next; return this.startsFrom.has(id);
	}
	reset(seed = this.seed): void {
		this.seed = seed; this.rng = randomFrom(seed); this.t = 0; this.done = false; this.trails.clear();
		this.inSetup = true;
		this.s = {};
		const missing = () => Object.keys(this.s).filter((k) => Number.isNaN(this.s[k]));
		try {
			// "return { q: 5, p: 20 - c.s.q }" reads q before it is stored. Asking again with q known gives what was meant.
			for (let pass = 0; pass < 5; pass++) {
				if (pass) { this.rng = randomFrom(seed); this.misses?.clear(); }
				const made = this.call("setup", () => this.spec.setup?.(this.ctx)); if (made && typeof made === "object") this.s = this.plain(made);
				if (!missing().length) break;
			}
			const bad = missing(); if (bad.length) throw new Error(`in setup: ${bad.map((k) => `"${k}"`).join(" and ")} came out as NaN. c.s is still empty inside setup(c): work each value out with const first, then return them all.`);
		}
		finally { this.inSetup = false; }
	}
	/** Advance by one fixed step. */
	tick(): void {
		if (this.done) return;
		if (this.spec.rates) this.call("rates", () => this.integrate());
		if (this.spec.step) { const r = this.call("step", () => this.spec.step!(this.ctx)); if (r && typeof r === "object") this.s = this.plain(r); else if (r === false) this.done = true; }
		this.t += this.spec.dt;
		if (this.spec.duration !== undefined && this.t >= this.spec.duration - 1e-9) this.done = true;
		if (this.spec.until && this.call("until", () => this.spec.until!(this.ctx))) this.done = true;
	}
	/** Fourth-order Runge-Kutta: the author states the law, the engine does the arithmetic. */
	private integrate(): void {
		const s = this.s, h = this.spec.dt, t = this.t; const add = (a: any, b: any, k: number): any => Array.isArray(a) ? a.map((v, i) => add(v, b[i], k)) : a + b * k;
		const slope = () => { const r = this.spec.rates!(this.ctx); if (!r || typeof r !== "object") throw new Error("rates(c) must return an object with the rate of change of each value, for example { x: c.s.v, v: -9.81 }"); for (const [k, v] of Object.entries(r)) { if (!(k in s)) throw new Error(`rates(c) returned "${k}", but setup(c) did not return a starting value for it. State: ${Object.keys(s).join(", ") || "empty"}`); if (!(Array.isArray(v) ? v.flat(3) : [v]).every(finite)) throw new Error(`the rate of "${k}" is ${JSON.stringify(v)}, not a finite number`); } return r; };
		const first = slope(); const keys = Object.keys(first); const from = Object.fromEntries(keys.map((k) => [k, s[k]])); const at = (r: any, k: number) => { this.t = t + k; for (const key of keys) s[key] = add(from[key], r[key], k); return slope(); };
		try { const b = at(first, h / 2), c = at(b, h / 2), d = at(c, h); for (const key of keys) s[key] = add(add(add(add(from[key], first[key], h / 6), b[key], h / 3), c[key], h / 3), d[key], h / 6); } finally { this.t = t; }
	}
	/** State values that rates(c) leaves untouched. */
	frozen(): string[] { const r = this.spec.rates?.(this.ctx); return r && typeof r === "object" ? Object.keys(this.s).filter((k) => typeof this.s[k] === "number" && !(k in r)) : []; }
	/** State values whose rate is exactly 0 at this moment, while others change. */
	idle(): string[] { const r = this.spec.rates && this.call("rates", () => this.spec.rates!(this.ctx)); if (!r || typeof r !== "object") return []; const zero = Object.keys(r).filter((k) => r[k] === 0); return zero.length < Object.keys(r).length ? zero : []; }
	/** False while the author's `when` says that this control has nothing to do. */
	shows(c: Control): boolean { return !c.when || !!this.call(`controls.${c.id}`, () => c.when!(this.ctx)); }
	press(c: Control): void { this.call(`controls.${c.id}`, () => c.press!(this.ctx)); }
	drag(d: Drag, x: number, y: number): void { this.call(`drag "${d.label}"`, () => d.move(this.ctx, x, y)); }
	/** Where the handle is, or null while there is nothing to pull. */
	handle(d: Drag): Vec | null { const v = this.call(`drag "${d.label}"`, () => d.when && !d.when(this.ctx) ? null : d.at(this.ctx)); if (v === null) return null; if (!Array.isArray(v) || !v.every(finite)) throw new Error(`drag "${d.label}" at() must return [x, y]`); return v; }
	get main(): Picture { return this.spec.pictures[0]!; }
	private paint(pic: Picture): void { this.shapes = []; if (pic.draw) this.call(pic === this.main ? "draw" : `the draw of picture "${pic.title}"`, () => pic.draw!(this.ctx)); }
	frame(pic = this.main): Shape[] {
		this.range = this.bounds(pic); this.faults = [];
		try { this.paint(pic); }
		catch (e) { if (this.faults.length) (e as Error).message = [...this.faults, (e as Error).message].join("\n"); throw e; }
		if (this.faults.length) throw new Error(this.faults.join("\n"));
		return this.shapes;
	}
	/** The pitch to play now, in hertz, or null for silence. */
	tone(): { hz: number; volume: number } | null {
		const v = this.spec.sound && this.call("sound", () => this.spec.sound!(this.ctx)); if (v === undefined || v === null || v === false) return null;
		const hz = Number(typeof v === "object" ? v.hz ?? v.frequency : v), volume = Number(typeof v === "object" ? v.volume ?? 1 : 1);
		if (!finite(hz) || !finite(volume)) throw new Error(`sound(c) must return a pitch in hertz, such as 440, got ${JSON.stringify(v)}`);
		return { hz: Math.min(8000, Math.max(30, hz)), volume: Math.min(1, Math.max(0, volume)) };
	}
	value(r: Readout): Value { const v = this.call(`readout "${r.label}"`, () => r.f(this.ctx)); if (!v || typeof v !== "object" || !("value" in v)) return v; if (!r.unit && typeof v.unit === "string") r.unit = v.unit; return v.value; }
	sample(g: Graph, i: number, x?: number): number { return Number(this.call(`graph "${g.title}"`, () => g.curve ? g.series[i]!.f(x as any, this.ctx) : g.series[i]!.f(this.ctx))); }
	marker(g: Graph): Vec | null { const v = g.marker && this.call(`graph "${g.title}" marker`, () => g.marker!(this.ctx)); return Array.isArray(v) && v.every(finite) ? v : null; }
	/** Ranges may be fixed pairs, functions of c, or left out and measured. */
	resolve(value: any, name: string): Vec | undefined {
		const v = typeof value === "function" ? this.call(name, () => value(this.ctx)) : value;
		if (v === undefined || v === null || v === "auto" || v === true) return undefined;
		if (!Array.isArray(v) || v.length !== 2 || !v.every(finite) || v[0]! >= v[1]!) throw new Error(`${name} must be [min, max] with max above min, got ${JSON.stringify(v)}`);
		return v;
	}
	bounds(pic = this.main): Bounds {
		const view = typeof pic.view === "function" ? this.call("view", () => pic.view(this.ctx)) ?? {} : pic.view;
		const x = this.resolve(view.x, "view.x"), y = this.resolve(view.y, "view.y"), z = this.resolve(view.z, "view.z");
		const depth = pic.three ? { z: z ?? [-1, 1] } : {};
		if (x && y) return { x, y, ...depth };
		let auto = this.auto.get(pic); if (!auto) this.auto.set(pic, auto = this.measure(pic, x, y));
		return { x: x ?? auto.x, y: y ?? auto.y, ...depth };
	}
	/** True when the author fixed the range, so the page may widen it for large settings. */
	fixed(pic: Picture): boolean { return !pic.three && typeof pic.view === "object" && Array.isArray(pic.view.x) && Array.isArray(pic.view.y); }
	/** Play the first seconds on a copy and look at every third of a second. */
	private preview(visit: () => void, budgetMs = Infinity): void {
		const keep = { p: { ...this.p }, s: this.s, t: this.t, done: this.done, rng: this.rng, range: this.range, shapes: this.shapes, trails: [...this.trails] }; const start = Date.now();
		try { this.reset(); for (let i = 0; i <= 480 && !this.done; i++) { if (i % 40 === 0) { visit(); if (Date.now() - start > budgetMs) break; } if (!this.animated) break; this.tick(); } if (this.done) visit(); }
		finally { Object.assign(this.p, keep.p); this.s = keep.s; this.t = keep.t; this.done = keep.done; this.rng = keep.rng; this.range = keep.range; this.shapes = keep.shapes; this.trails.clear(); for (const [k, v] of keep.trails) this.trails.set(k, v); }
	}
	/** Where the moving things will go with the settings of now, so the camera can stand back before the run instead of during it. */
	ahead(pic: Picture): Bounds {
		const b = this.bounds(pic); let far: Bounds = b;
		if (pic.draw && this.fixed(pic)) try { this.preview(() => { this.range = b; this.paint(pic); far = grow(far, keepsIn(this.shapes, b)); }, 20); } catch { /* the run itself reports the error */ }
		return far;
	}
	/** No view given: fit around what the first seconds draw. */
	private measure(pic: Picture, x?: Vec, y?: Vec): Bounds {
		const b = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] };
		this.preview(() => {
			this.range = { x: x ?? [-10, 10], y: y ?? [-10, 10] }; this.paint(pic);
			for (const q of this.shapes) for (const pt of q.kind === "path" ? q.pts : q.kind === "text" && q.note ? [] : [q.at]) { const r = q.kind === "disc" && !q.px ? q.r : 0; b.x = [Math.min(b.x[0]!, pt[0]! - r), Math.max(b.x[1]!, pt[0]! + r)]; b.y = [Math.min(b.y[0]!, pt[1]! - r), Math.max(b.y[1]!, pt[1]! + r)]; }
		});
		const pad = (r: Vec): Vec => { if (!Number.isFinite(r[0]!) || !Number.isFinite(r[1]!)) return [-10, 10]; const m = Math.max((r[1]! - r[0]!) * 0.1, 0.5); return [r[0]! - m, r[1]! + m]; };
		return { x: pad(b.x), y: pad(b.y) };
	}
	get animated(): boolean { return !!this.spec.step || !!this.spec.rates || this.readsTime || this.spec.graphs.some((g) => !g.curve); }
	settings(): Record<string, Value> { return Object.fromEntries(this.spec.controls.filter((c) => c.type !== "button").map((c) => [c.unit ? `${c.label} (${c.unit})` : c.label, this.p[c.id]])); }
}

export function format(v: Value | undefined, digits?: number): string {
	if (typeof v === "boolean") return v ? "Yes" : "No"; if (typeof v !== "number") return String(v ?? "");
	if (!Number.isFinite(v)) return "–"; if (digits !== undefined) return v.toFixed(Math.min(8, Math.max(0, digits))); const a = Math.abs(v);
	if (a !== 0 && (a >= 1e6 || a < 1e-3)) { const [m, e] = v.toExponential(2).split("e"); return `${m} × 10${[...String(Number(e))].map((d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)] ?? "⁻").join("")}`; }
	return a >= 1000 ? Math.round(v).toLocaleString("en-US") : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}
