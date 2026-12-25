/**
 * The page side of the simulation engine: canvas, transport, controls,
 * readouts, graphs and guided steps. The author's script never touches it.
 */
import { Sim, format, SERIES, type Control, type Drag, type Graph, type Value, share } from "./model.ts";
import type { Shape, Vec, Words } from "./shapes.ts";
import type { Bounds, Picture } from "./model.ts";
import { checkSim } from "./check.ts";
import { type Box, type Camera, extent, flatCamera, grow, heightFor, keepsIn, type Memory, placeWords, radius, standBack, turnedCamera } from "./layout.ts";

const LIGHT: Record<string, string> = { blue: "#2a78d6", orange: "#eb6834", teal: "#1baf7a", yellow: "#eda100", pink: "#e87ba4", green: "#008300", purple: "#4a3aa7", red: "#e34948", ink: "#13231a", muted: "#52635a", gray: "#7c8a82", grey: "#7c8a82", faint: "#dde6de", accent: "#14744a", white: "#ffffff", black: "#13231a", paper: "#ffffff" };
const DARK: Record<string, string> = { blue: "#3987e5", orange: "#d95926", teal: "#199e70", yellow: "#c98500", pink: "#d55181", green: "#1f9a3d", purple: "#9085e9", red: "#e66767", ink: "#edf3ee", muted: "#a3b2a8", gray: "#8b9a91", grey: "#8b9a91", faint: "#2c3831", accent: "#7fd3a3", white: "#edf3ee", black: "#edf3ee", paper: "#131a16" };
/** The same colors for words, dark enough to read on white. */
const WORDS: Record<string, string> = { blue: "#1f66bd", orange: "#b8461a", teal: "#0e7a53", yellow: "#8a6100", pink: "#b23a6f", red: "#c02d2c", gray: "#52635a", grey: "#52635a" };
const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';

const CSS = `
:root{color-scheme:light;--paper:#fff;--soft:#f1f6f1;--edge:#dde6de;--ink:#13231a;--muted:#52635a;--accent:#14744a;--accent-ink:#fff;--hover:#e3e8e3;--error:#b23a26}
:root[data-theme=dark]{color-scheme:dark;--paper:#131a16;--soft:#1c2520;--edge:#2c3831;--ink:#edf3ee;--muted:#a3b2a8;--accent:#7fd3a3;--accent-ink:#0e1a13;--hover:#26312b;--error:#f0937f}
*{box-sizing:border-box}[hidden]{display:none!important}html,body{margin:0;background:var(--paper)}body{color:var(--ink);font:400 15px/1.45 ${FONT};-webkit-font-smoothing:antialiased}
.sim{padding:16px;display:grid;gap:14px;max-width:1100px;margin:auto}
.sim p{margin:0;text-wrap:pretty}.about{color:var(--muted)}
.stage{position:relative;min-width:0}.stage canvas{display:block;width:100%;border-radius:14px;touch-action:pan-y;outline-offset:3px}
.stage canvas.grab{cursor:grab}.stage canvas.grabbing{cursor:grabbing}
.work{display:grid;gap:16px}.main{display:grid;gap:12px;align-content:start;min-width:0}
@media(min-width:720px){.work.side{grid-template-columns:minmax(0,1fr) 248px}}
.bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
button,select{font:550 15px/1.2 ${FONT};color:var(--ink);background:var(--soft);border:1px solid var(--edge);border-radius:99px;min-height:44px;padding:0 16px;cursor:pointer;transition:background-color .15s,transform .12s}
button:hover,select:hover{background:var(--hover)}button:active{transform:scale(.97)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);min-width:104px;display:inline-flex;gap:8px;align-items:center;justify-content:center}
button.primary svg{width:14px;height:14px;fill:currentColor}
button[aria-pressed=true]{background:var(--ink);color:var(--paper);border-color:var(--ink)}button:disabled{opacity:.45;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.time{flex:1 1 120px;display:flex;align-items:center;gap:10px;min-width:120px;color:var(--muted);font-variant-numeric:tabular-nums;font-size:13px}
@media(max-width:460px){.time{min-width:84px;flex-basis:84px}.time output{display:none}.bar button{padding:0 13px}button.primary{min-width:96px}}.time input{flex:1;min-width:0}.time output{min-width:46px;text-align:right}
.out{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:10px 18px}
.out div{min-width:0}.out dt{color:var(--muted);font-size:13px}.out dd{margin:0;font-size:23px;font-weight:620;letter-spacing:-.015em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.out small{font-size:14px;font-weight:450;color:var(--muted);letter-spacing:0}
.controls{display:grid;gap:14px;align-content:start;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}.side>.controls{grid-template-columns:minmax(0,1fr)}
.field{display:grid;gap:2px;min-width:0}.field .top{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 8px;align-items:baseline}.field .top label{flex:1 1 62%}.field label,.legend{font-weight:550}.field output{white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--muted)}
.row{display:flex;flex-wrap:wrap;gap:6px}.row button{min-height:44px;padding:0 14px}
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:44px;margin:0;background:none;cursor:pointer;touch-action:pan-y}
input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:9px;background:linear-gradient(var(--accent),var(--accent)) 0/var(--at,50%) 100% no-repeat,var(--edge)}
input[type=range]::-moz-range-track{height:6px;border-radius:9px;background:var(--edge)}input[type=range]::-moz-range-progress{height:6px;border-radius:9px;background:var(--accent)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;margin-top:-8px;border-radius:50%;background:var(--paper);border:2px solid var(--accent);box-shadow:0 1px 3px #0003;transition:transform .12s}
input[type=range]::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:var(--paper);border:2px solid var(--accent)}input[type=range]:active::-webkit-slider-thumb{transform:scale(1.15)}
.check{display:flex;gap:10px;align-items:center;min-height:44px;font-weight:550;cursor:pointer}.check input{width:20px;height:20px;accent-color:var(--accent)}
.guide{background:var(--soft);border-radius:14px;padding:12px 12px 12px 16px;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center}.guide b{font-weight:620}.guide .row{align-items:center;margin-left:auto;flex-wrap:nowrap}.guide .n{color:var(--muted);font-size:13px;margin-right:6px;white-space:nowrap}.guide p{flex:1 1 280px;min-height:2.9em;display:grid;align-content:center}.guide button{background:var(--paper)}
.graphs{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}.graph{min-width:0}.graph h2{font-size:14px;font-weight:600;margin:0 0 4px}.key{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px;color:var(--muted);margin-bottom:4px}.key i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:middle}.graph canvas{width:100%;display:block}
.stage h2{font-size:15px;font-weight:600;margin:0 0 6px}.said{margin:8px 0 0;padding:0;list-style:none;display:grid;gap:3px;align-content:start}.said li{display:flex;gap:8px}.said i{flex:none;width:9px;height:9px;border-radius:50%;margin-top:.45em}
.ask{border:1px solid var(--edge);border-radius:14px;padding:14px 16px;display:grid;gap:10px}.ask b{font-weight:620}.ask .answer{color:var(--ink)}
.small{font-size:13px;color:var(--muted)}.fail{color:var(--error);background:var(--soft);border-radius:14px;padding:14px 16px}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

type Host = { reportObservation?: (o: unknown) => void };
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
	const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k in e && k !== "list") (e as any)[k] = v; else e.setAttribute(k, String(v)); e.append(...kids); return e;
};
const ICON = { play: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z"/></svg>', pause: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 1.5h3v11h-3zM8.5 1.5h3v11h-3z"/></svg>' };
const ticks = (lo: number, hi: number, about: number): number[] => { const raw = (hi - lo) / Math.max(1, about); const b = 10 ** Math.floor(Math.log10(raw)); const step = b * [1, 2, 5, 10].find((m) => b * m >= raw)!; const out = []; for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9 && out.length < 40; i++) out.push(Number((i * step).toPrecision(10))); return out; };
/** A degree or percent sign touches its number; other units stand apart. */
const suffix = (unit: string) => !unit ? "" : /^[°%′″]/.test(unit) ? unit : ` ${unit}`;
/** Money is written "$4.00 per day", not "4.00 $ per day". */
const money = (text: string, unit: string): [string, string] => { if (/[a-z]{2}/i.test(text)) return [text, ""]; const m = /^([$€£¥₹])\s*(.*)$/.exec(unit); return m ? [text.startsWith("-") ? `−${m[1]}${text.slice(1)}` : m[1]! + text, m[2]!] : [text, unit]; };
const amount = (text: string, unit: string) => { const [t, u] = money(text, unit); return t + suffix(u); };
const tickText = (n: number) => n !== 0 && (Math.abs(n) >= 1e5 || Math.abs(n) < 1e-3) ? n.toExponential(0).replace("e+", "e") : String(n);

export function mount(raw: unknown): void {
	const root = document.documentElement; const host = () => (window as any).cognera as Host | undefined;
	document.head.append(h("style", { textContent: CSS }));
	let dark = root.dataset.theme === "dark"; const hex = (c: string | undefined) => { const k = (c ?? "blue").trim().toLowerCase(); return (dark ? DARK : LIGHT)[k] ?? c!; };
	const app = h("main", { className: "sim" }); (document.body ?? root.appendChild(document.createElement("body"))).append(app);
	const say = (message: string) => { try { parent.postMessage({ type: "demo-error", message }, "*"); } catch { /* detached */ } };
	let sim: Sim;
	try { sim = new Sim(raw); } catch (e) { const m = e instanceof Error ? e.message : String(e); app.append(h("p", { className: "fail" }, "This simulation could not start.")); say(m); throw e; }
	const { spec } = sim; const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches;

	// ── time ────────────────────────────────────────────────────────────────
	let playing = false, wanted = false, speed = spec.speed, visible = true, last = 0, owed = 0, failed = false, dirty = true, aimed = true;
	type Snap = { t: number; s: any; p: Record<string, any> }; let snaps: Snap[] = [], keep = true, scrub: number | null = null;
	const rows: { t: number; v: number[][] }[] = []; let sampled = -1;
	const guard = <T,>(f: () => T): T | undefined => { try { return f(); } catch (e) { if (!failed) { failed = true; playing = false; const m = e instanceof Error ? e.message : String(e); note.textContent = "The simulation stopped because of an error in its formulas. Reset it or change a control to try again."; note.hidden = false; say(m); } paintButton(); return undefined; } };
	const record = () => {
		if (sampled >= 0 && sim.t - sampled < 1 / 30 - 1e-9 && !sim.done) return; sampled = sim.t;
		if (keep) { try { const s = structuredClone(sim.s); if (!snaps.length && JSON.stringify(s).length > 60_000) keep = false; else snaps.push({ t: sim.t, s, p: { ...sim.p } }); } catch { keep = false; } if (!keep) snaps = []; if (snaps.length > 1800) snaps.splice(0, 300); }
		rows.push({ t: sim.t, v: spec.graphs.map((g) => g.curve ? [] : g.series.map((_, i) => sim.sample(g, i))) }); if (rows.length > 3600) rows.splice(0, 600);
	};
	const restart = (fresh = false) => { failed = false; note.hidden = true; snaps = []; rows.length = 0; sampled = -1; keep = true; scrub = null; owed = 0; aimed = true; guard(() => { sim.reset(fresh && sim.usesRandom ? (Math.floor(performance.now() * 1000) | 1) : sim.seed); record(); }); dirty = true; paintButton(); };
	/** Leaving the past: continue from the moment the learner scrubbed to. */
	const resume = () => { if (scrub === null) return; const snap = snaps[scrub]; if (snap) { snaps.length = scrub + 1; while (rows.length && rows.at(-1)!.t > snap.t + 1e-9) rows.pop(); for (const list of sim.trails.values()) while (list.length && list.at(-1)!.t > snap.t + 1e-9) list.pop(); sim.done = false; sampled = snap.t; } scrub = null; };
	const play = (on: boolean) => { wanted = on; if (on && failed) restart(); if (on && sim.done && scrub === null) restart(true); if (on) resume(); playing = on; last = 0; paintButton(); };

	// ── controls ────────────────────────────────────────────────────────────
	const sync: (() => void)[] = []; let report = 0;
	const touched = (again: boolean) => { dirty = true; aimed = true; if (failed || (again && (sim.t > 0 || scrub !== null)) || again) { restart(); if (wanted) playing = true; } else if (scrub !== null) resume(); tell(700); paintButton(); };
	const assign = (id: string, v: Value) => { guard(() => { touched(sim.set(id, v)); }); for (const f of sync) f(); };
	let tween = 0;
	/** Presets and guided steps glide to their settings, so the change can be followed. */
	const glide = (set: Record<string, Value>) => {
		cancelAnimationFrame(tween); const from = { ...sim.p }; const start = performance.now(); const instant = quiet || Object.keys(set).some((k) => sim.startsFrom.has(k));
		const go = () => { const k = instant ? 1 : Math.min(1, (performance.now() - start) / 600); const e = 1 - (1 - k) ** 3; guard(() => { let again = false; for (const [id, v] of Object.entries(set)) { const c = spec.controls.find((x) => x.id === id)!; again = sim.set(id, c.type === "range" && k < 1 ? from[id] + (Number(v) - from[id]) * e : v) || again; } touched(again); }); for (const f of sync) f(); if (k < 1) tween = requestAnimationFrame(go); }; go();
	};
	const field = (c: Control): HTMLElement => {
		const id = `c-${c.id}`;
		if (c.type === "button") return h("button", { type: "button", onclick: () => { if (failed) restart(); resume(); guard(() => sim.press(c)); for (const f of sync) f(); dirty = true; tell(700); if (sim.animated && !playing && !quiet) play(true); } }, c.label);
		if (c.type === "toggle") { const input = h("input", { type: "checkbox", id, checked: sim.p[c.id], onchange: () => assign(c.id, input.checked) }); sync.push(() => { input.checked = sim.p[c.id]; }); return h("label", { className: "check" }, input, c.label); }
		if (c.type === "choice") {
			if (c.options.length > 5) { const input = h("select", { id, onchange: () => assign(c.id, c.options[input.selectedIndex]!.value) }, ...c.options.map((o) => h("option", {}, o.label))); const f = () => { input.selectedIndex = c.options.findIndex((o) => o.value === sim.p[c.id]); }; f(); sync.push(f); return h("div", { className: "field" }, h("label", { htmlFor: id }, c.label), input); }
			const buttons = c.options.map((o) => h("button", { type: "button", onclick: () => assign(c.id, o.value) }, o.label)); const f = () => buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(c.options[i]!.value === sim.p[c.id]))); f(); sync.push(f);
			return h("div", { className: "field", role: "group", "aria-label": c.label }, h("span", { className: "legend" }, c.label), h("div", { className: "row" }, ...buttons));
		}
		const digits = Math.min(6, (String(c.step).split(".")[1] ?? "").length); const out = h("output", { htmlFor: id }); const input = h("input", { type: "range", id, min: String(c.min), max: String(c.max), step: String(c.step), oninput: () => { cancelAnimationFrame(tween); assign(c.id, Number(input.value)); } });
		const f = () => { const v = sim.p[c.id] as number; input.value = String(v); input.style.setProperty("--at", `${(v - c.min) / (c.max - c.min) * 100}%`); const text = amount(format(v, digits), c.unit); out.textContent = text; input.setAttribute("aria-valuetext", text); }; f(); sync.push(f);
		return h("div", { className: "field" }, h("div", { className: "top" }, h("label", { htmlFor: id }, c.label), out), input);
	};

	// ── layout ──────────────────────────────────────────────────────────────
	const canvas = h("canvas", { tabIndex: 0, role: "img" }); const note = h("p", { className: "fail", hidden: true, role: "status" });
	const playButton = h("button", { type: "button", className: "primary", onclick: () => play(!playing) }); const resetButton = h("button", { type: "button", onclick: () => { restart(true); play(!quiet && spec.autoplay); tell(700); } }, "Reset");
	const slider = h("input", { type: "range", min: "0", max: "0", step: "1", value: "0", "aria-label": "Time", oninput: () => { playing = false; wanted = false; scrub = Number(slider.value); const snap = snaps[scrub]; if (snap) { sim.s = structuredClone(snap.s); sim.t = snap.t; Object.assign(sim.p, snap.p); for (const f of sync) f(); } if (scrub === snaps.length - 1) scrub = null; dirty = true; paintButton(); tell(900); } }); const clock = h("output");
	const speeds = [0.25, 0.5, 1, 2]; const pace = h("button", { type: "button", "aria-label": "Playback speed", onclick: () => { const r = speed / spec.speed; speed = spec.speed * speeds[(speeds.indexOf(r) + 1) % speeds.length]!; pace.textContent = `${speed / spec.speed}×`; } }, "1×");
	const bar = h("div", { className: "bar" }, playButton, resetButton, h("div", { className: "time" }, slider, clock), pace);
	function paintButton() { const over = sim.done && scrub === null; playButton.innerHTML = playing ? `${ICON.pause}Pause` : `${ICON.play}${over ? "Replay" : "Play"}`; }
	/** Values that have only been whole numbers so far are counts: 3 swings, not 3.00. */
	const counts = spec.readouts.map(() => true); const values = spec.readouts.map(() => h("dd")); const out = h("dl", { className: "out" }, ...spec.readouts.map((r, i) => h("div", {}, h("dt", {}, r.label), values[i]!))); out.style.margin = "0";
	const presets = spec.presets.length ? [h("div", { className: "field", role: "group", "aria-label": "Try" }, h("span", { className: "legend" }, "Try"), h("div", { className: "row" }, ...spec.presets.map((x) => h("button", { type: "button", onclick: () => { glide(x.set); if (sim.animated && !quiet) play(true); } }, x.name))))] : [];
	const fields = spec.controls.map((c) => { const e = field(c); if (c.when) sync.push(() => { e.hidden = guard(() => sim.shows(c)) === false; }); return e; }); let known = "";
	const panel = h("div", { className: "controls" }, ...presets, ...fields);
	const graphs = spec.graphs.map((g) => { const c = h("canvas", { role: "img", "aria-label": `Graph: ${g.title}` }); const key = h("div", { className: "key" }, ...(g.series.length > 1 ? g.series.map((s) => { const i = h("i"); i.dataset.color = s.color; return h("span", {}, i, s.name); }) : [])); return { g, c, ctx: c.getContext("2d")!, key, el: h("section", { className: "graph" }, h("h2", {}, g.title), key, c), hover: null as number | null }; });
	const guide = h("section", { className: "guide", "aria-label": "Guided steps" }); let at = 0;
	const showStep = (i: number, apply: boolean) => {
		at = i; const s = spec.steps[i]!; guide.replaceChildren(h("p", { "aria-live": "polite" }, ...(s.title ? [h("b", {}, s.title)] : []), h("span", {}, s.say)), h("div", { className: "row" }, h("span", { className: "n" }, `${i + 1} of ${spec.steps.length}`), h("button", { type: "button", disabled: i === 0, onclick: () => showStep(i - 1, true) }, "Back"), h("button", { type: "button", disabled: i === spec.steps.length - 1, onclick: () => showStep(i + 1, true) }, "Next")));
		if (!apply) return; if (Object.keys(s.set).length) glide(s.set); if (s.restart) restart(); if (s.play !== undefined) play(s.play && !quiet); else if (sim.animated && !quiet && sim.done) play(true);
	};
	// ── questions before watching ───────────────────────────────────────────
	const asked = h("section", { className: "ask", "aria-label": "Your prediction" });
	const askNext = (i: number) => {
		const q = spec.asks[i]; const begin = () => { guide.hidden = !!spec.asks[i + 1]; if (sim.animated && spec.autoplay && !quiet) play(true); }; if (!q) { asked.remove(); begin(); return; } guide.hidden = true;
		const after = h("p", { className: "answer", hidden: true, role: "status" }); const skip = h("button", { type: "button", onclick: () => askNext(i + 1) }, "Skip");
		const buttons = q.options.map((o, k) => h("button", { type: "button", onclick: () => { buttons.forEach((b, n) => b.setAttribute("aria-pressed", String(n === k))); after.hidden = false; after.replaceChildren(h("b", {}, k === q.answer ? "Yes. " : `Not quite: ${q.options[q.answer]!}. `), q.say); if (spec.asks[i + 1]) skip.textContent = "Next question"; else skip.remove(); begin(); } }, o));
		asked.replaceChildren(h("p", {}, h("b", {}, q.question)), h("div", { className: "row" }, ...buttons, skip), after);
	};
	// ── sound ───────────────────────────────────────────────────────────────
	let audio: { ctx: AudioContext; tone: OscillatorNode; level: GainNode } | null = null, loud = false;
	const hush = h("button", { type: "button", "aria-pressed": "false", onclick: () => { loud = !loud; if (loud && !audio) { const ctx = new AudioContext(), tone = ctx.createOscillator(), level = ctx.createGain(); level.gain.value = 0; tone.connect(level).connect(ctx.destination); tone.start(); audio = { ctx, tone, level }; } void audio?.ctx.resume(); hush.setAttribute("aria-pressed", String(loud)); hush.textContent = loud ? "Sound on" : "Sound off"; dirty = true; } }, "Sound off");
	const sing = () => { if (!audio) return; const now = audio.ctx.currentTime; const v = loud && (playing || !sim.animated) && visible ? guard(() => sim.tone()) : null; if (v) audio.tone.frequency.setTargetAtTime(v.hz, now, 0.02); audio.level.gain.setTargetAtTime(v ? 0.08 * v.volume : 0, now, 0.03); };
	if (spec.sound) (sim.animated ? bar : panel).append(hush);

	const hasPanel = panel.childElementCount > 0; const main = h("div", { className: "main" }, h("div", { className: "stage" }, canvas), note, ...(sim.animated ? [bar] : []), ...(spec.readouts.length ? [out] : []));
	const work = h("div", { className: `work${hasPanel ? " side" : ""}` }, main, ...(hasPanel ? [panel] : []));
	if (!spec.pictures[0]!.draw) canvas.hidden = true;
	if (spec.about) app.append(h("p", { className: "about" }, spec.about)); if (spec.asks.length) app.append(asked); if (spec.steps.length) { app.append(guide); showStep(0, false); guide.hidden = !!spec.asks.length; }
	app.append(work); const extra = h("div", { className: "graphs" }, ...graphs.map((x) => x.el)); if (graphs.length || spec.pictures.length > 1) app.append(extra); if (spec.assumptions) app.append(h("p", { className: "small" }, `Simplified: ${spec.assumptions}`));

	// ── pictures ────────────────────────────────────────────────────────────
	const fitCanvas = (c: HTMLCanvasElement, x: CanvasRenderingContext2D, w: number, ht: number) => { const d = Math.min(3, devicePixelRatio || 1); if (c.width !== Math.round(w * d) || c.height !== Math.round(ht * d)) { c.width = Math.round(w * d); c.height = Math.round(ht * d); c.style.height = `${ht}px`; } x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, ht); };
	const shadeOf = (c: string, k: number) => { const m = /^#(..)(..)(..)$/.exec(c); if (!m) return c; const to = dark ? 20 : 255; return `rgb(${m.slice(1).map((x) => { const n = parseInt(x, 16); return Math.round(k >= 1 ? n : dark ? n * k + to * (1 - k) : n * (0.35 + 0.65 * k)); }).join(",")})`; };
	let grabbed: Drag | null = null, focusHandle = 0;
	/** One picture: its camera, its drawing, and the sentences under it. */
	const stage = (pic: Picture, canvas: HTMLCanvasElement, handles: Drag[]) => {
		const g2 = canvas.getContext("2d")!; const said = h("ul", { className: "said", hidden: true }); const memory: Memory = new Map(); const v = typeof pic.view === "object" ? pic.view : {};
		let view = sim.bounds(pic), shown = view, far = view, cam: Camera, lines = 0; const me = { yaw: -0.65, pitch: 0.42 };
		const measure = (text: string, size: number) => { g2.font = `550 ${size}px ${FONT}`; return g2.measureText(text).width; };
		const camera = () => {
			view = sim.bounds(pic); const near = (a: Vec, b: Vec) => a.map((n, i) => Math.abs(b[i]! - n) < Math.abs(b[1]! - b[0]!) * 1e-3 ? b[i]! : n + (b[i]! - n) * 0.18);
			const want: Bounds = sim.fixed(pic) ? standBack(view, far) : view;
			shown = quiet || !playing ? want : { x: near(shown.x, want.x), y: near(shown.y, want.y), ...(want.z ? { z: near(shown.z ?? want.z, want.z) } : {}) }; if (shown.x.some((n, i) => n !== want.x[i]) || shown.y.some((n, i) => n !== want.y[i])) dirty = true;
			const W = canvas.clientWidth || 600, H = heightFor(pic.view, pic.three, view, W, pic === sim.main); cam = pic.three ? turnedCamera(shown, W, H, me.yaw, me.pitch) : flatCamera(v, shown, W, H);
		};
		const unmap = (px: number, py: number): [number, number] => { const a = cam.map([0, 0]), b = cam.map([1, 1]); return [(px - a[0]) / (b[0] - a[0]), (py - a[1]) / (b[1] - a[1])]; };
		/** Paper, grid and numbers. Returns the places taken by the names of the axes. */
		const backdrop = (): Box[] => {
			const { W, H, map, pad } = cam; g2.fillStyle = hex("paper"); g2.fillRect(0, 0, W, H); g2.font = `12px ${FONT}`; g2.lineWidth = 1; if (v.axes === false) return [];
			if (pic.three) { const z0 = shown.z![0]!; g2.strokeStyle = hex("faint"); g2.beginPath(); for (const x of ticks(shown.x[0]!, shown.x[1]!, 8)) { const a = map([x, shown.y[0]!, z0]), b = map([x, shown.y[1]!, z0]); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); } for (const y of ticks(shown.y[0]!, shown.y[1]!, 8)) { const a = map([shown.x[0]!, y, z0]), b = map([shown.x[1]!, y, z0]); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); } g2.stroke();
				g2.fillStyle = hex("muted"); g2.textAlign = "center"; const taken: Box[] = []; for (const [n, p] of [[v.xLabel ?? "x", [shown.x[1]!, shown.y[0]!, z0]], [v.yLabel ?? "y", [shown.x[0]!, shown.y[1]!, z0]], [v.zLabel ?? "z", [shown.x[0]!, shown.y[0]!, shown.z![1]!]]] as [string, Vec][]) { const a = map(p), w = g2.measureText(n).width; const x = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, a[0])); g2.fillText(n, x, a[1] - 6); taken.push([x - w / 2, a[1] - 18, x + w / 2, a[1] - 4]); } const a = map([shown.x[0]!, shown.y[0]!, z0]), b = map([shown.x[0]!, shown.y[0]!, shown.z![1]!]); g2.strokeStyle = hex("gray"); g2.beginPath(); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); g2.stroke(); return taken; }
			const [x0, y0] = unmap(pad, H - pad), [x1, y1] = unmap(W, 0); const grid = v.grid !== false; g2.fillStyle = hex("muted"); g2.strokeStyle = hex("faint"); g2.beginPath();
			g2.textAlign = "center"; g2.textBaseline = "top"; const xl = v.xLabel, yl = v.yLabel; const xw = xl ? g2.measureText(xl).width + 14 : 0; const yw = yl ? 18 : 0;
			for (const x of ticks(x0, x1, W / 72)) { const [a] = map([x, 0]); if (grid) { g2.moveTo(a, 0); g2.lineTo(a, H - pad); } const n = tickText(x); if (a > pad + 8 && a + g2.measureText(n).width / 2 < W - xw) g2.fillText(n, a, H - 18); }
			g2.textBaseline = "middle"; g2.textAlign = "left"; const ys = ticks(y0, y1, H / 52); for (const y of ys) { const b = map([0, y])[1]; if (grid) { g2.moveTo(pad, b); g2.lineTo(W, b); } } g2.stroke();
			g2.strokeStyle = hex("gray"); g2.beginPath(); if (y0 < 0 && y1 > 0) { const b = map([0, 0])[1]; g2.moveTo(pad, b); g2.lineTo(W, b); } if (x0 < 0 && x1 > 0) { const a = map([0, 0])[0]; g2.moveTo(a, 0); g2.lineTo(a, H - pad); } g2.globalAlpha = 0.55; g2.stroke(); g2.globalAlpha = 1;
			for (const y of ys) { const b = map([0, y])[1]; if (b > 10 + yw && b < H - pad - 4) { const s = tickText(y); g2.strokeStyle = hex("paper"); g2.lineWidth = 4; g2.strokeText(s, 2, b); g2.fillText(s, 2, b); } }
			if (xl) { g2.textAlign = "right"; g2.textBaseline = "top"; g2.fillText(xl, W - 4, H - 18); } if (!yl) return []; g2.textAlign = "left"; g2.textBaseline = "top"; g2.strokeStyle = hex("paper"); g2.lineWidth = 4; g2.strokeText(yl, 2, 4); g2.fillText(yl, 2, 4); return [[0, 0, g2.measureText(yl).width + 6, 20]];
		};
		const paintShapes = (shapes: Shape[]) => {
			const { map } = cam; let items = shapes.filter((q) => q.kind !== "text" || q.icon).map((q) => { const pts = (q.kind === "path" ? q.pts : [q.at]).map(map); return { q, pts, z: pts.reduce((a, b) => a + b[2], 0) / pts.length }; });
			if (pic.three) items = items.sort((a, b) => b.z - a.z); g2.lineJoin = "round"; g2.lineCap = "round";
			for (const { q, pts } of items) {
				if (q.kind === "text") { const [x, y] = pts[0]!; g2.save(); g2.translate(x, y); if (q.flip) g2.scale(-1, 1); g2.font = `${q.size}px ${FONT}`; g2.textAlign = "center"; g2.textBaseline = "middle"; g2.fillStyle = hex(q.color); g2.fillText(q.text, 0, 0); g2.restore(); continue; }
				g2.globalAlpha = q.opacity;
				if (q.kind === "disc") {
					const [x, y] = pts[0]!; const r = radius(q, cam); g2.beginPath(); g2.arc(x, y, r, 0, 7);
					if (q.fill) { const c = hex(q.fill); if (q.ball || (pic.three && !q.px)) { const s = g2.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r); s.addColorStop(0, "#ffffffcc"); s.addColorStop(0.25, c); s.addColorStop(1, shadeOf(c, 0.6)); g2.fillStyle = c; g2.fill(); g2.fillStyle = s; } else g2.fillStyle = c; g2.fill(); }
					if (q.stroke) { g2.strokeStyle = hex(q.stroke); g2.lineWidth = q.width; g2.stroke(); }
				} else {
					g2.beginPath(); pts.forEach((p, i) => i ? g2.lineTo(p[0], p[1]) : g2.moveTo(p[0], p[1])); if (q.closed) g2.closePath(); g2.setLineDash(q.dash ? [7, 6] : []);
					if (q.fill) { g2.fillStyle = q.shade === undefined ? hex(q.fill) : shadeOf(hex(q.fill), q.shade); g2.fill(); } if (q.stroke) { g2.strokeStyle = q.shade === undefined ? hex(q.stroke) : shadeOf(hex(q.stroke), q.shade * 0.85); g2.lineWidth = q.width; g2.stroke(); } g2.setLineDash([]);
					if (q.arrow) { const a = pts[0]!, b = pts.at(-1)!; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 2) { const s = Math.min(7 + q.width * 1.6, l * 0.7), k = Math.atan2(b[1] - a[1], b[0] - a[0]); g2.fillStyle = hex(q.stroke); g2.beginPath(); g2.moveTo(b[0] + Math.cos(k) * 1.5, b[1] + Math.sin(k) * 1.5); g2.lineTo(b[0] - s * Math.cos(k - 0.42), b[1] - s * Math.sin(k - 0.42)); g2.lineTo(b[0] - s * Math.cos(k + 0.42), b[1] - s * Math.sin(k + 0.42)); g2.fill(); } }
				}
				g2.globalAlpha = 1;
			}
		};
		/** The solid color a word stands on, if it stands on one. */
		const ground = (shapes: Shape[], [l, t, r, b]: Box): string | undefined => { let c: string | undefined; for (const q of shapes) if (q.kind === "path" && q.closed && q.fill && q.opacity > 0.6 && q.shade === undefined) { const e = extent(q), a = cam.map([e.x[0]!, e.y[1]!]), z = cam.map([e.x[1]!, e.y[0]!]); if (q.pts.length === 4 && a[0] <= l && a[1] <= t && z[0] >= r && z[1] >= b) c = hex(q.fill); } return c; };
		const bright = (c: string) => { const m = /^#(..)(..)(..)$/.exec(c); return !!m && parseInt(m[1]!, 16) * 0.3 + parseInt(m[2]!, 16) * 0.59 + parseInt(m[3]!, 16) * 0.11 > 150; };
		const paintWords = (shapes: Shape[], taken: Box[]) => {
			for (const p of placeWords(shapes, cam, measure, quiet ? undefined : memory, taken)) {
				if (p.moving) dirty = true;
				if (p.leader) { const [a, b, c, d] = p.leader; g2.strokeStyle = hex("gray"); g2.lineWidth = 1; g2.beginPath(); g2.moveTo(a, b); g2.lineTo(c, d); g2.stroke(); }
				g2.font = `550 ${p.size}px ${FONT}`; g2.textAlign = "center"; g2.textBaseline = "middle"; g2.lineWidth = 4; const on = ground(shapes, p.box); g2.strokeStyle = hex("paper"); g2.fillStyle = on ? bright(on) ? "#13231a" : "#ffffff" : (!dark && WORDS[p.q.color.trim().toLowerCase()]) || hex(p.q.color);
				p.lines.forEach((line, i) => { const y = p.y + (i - (p.lines.length - 1) / 2) * p.size * 1.2; if (!on) g2.strokeText(line, p.x, y); g2.fillText(line, p.x, y); });
			}
			// Sentences go under the picture. The space stays, so the page doesn't move when one goes away.
			const notes = shapes.filter((q): q is Words => q.kind === "text" && !!q.note).filter((q, i, all) => all.findIndex((x) => x.text === q.text) === i).slice(0, 5); const key = notes.map((q) => q.text + q.color).join("\n") + dark;
			if (said.dataset.key !== key) { said.dataset.key = key; said.hidden = !notes.length && !lines; said.replaceChildren(...notes.map((q) => { const plain = /^(ink|muted|black|white|gr[ae]y)$/.test(q.color); const li = h("li", {}, ...(plain ? [] : [h("i")]), h("span", {}, q.text)); if (!plain) (li.firstChild as HTMLElement).style.background = hex(q.color); if (q.color === "muted") li.style.color = "var(--muted)"; return li; })); if (said.offsetHeight > lines) { lines = said.offsetHeight; said.style.minHeight = `${lines}px`; } }
		};
		const paintHandles = (shapes: Shape[]) => { const { map } = cam; handles.forEach((d, i) => { const at = sim.handle(d); if (!at) return; const [x, y] = map(at); const active = grabbed === d || (document.activeElement === canvas && focusHandle === i); g2.beginPath(); g2.arc(x, y, active ? 19 : 16, 0, 7); g2.strokeStyle = hex(d.color); g2.globalAlpha = 0.25; g2.lineWidth = active ? 7 : 4; g2.stroke(); g2.globalAlpha = 1; if (shapes.some((q) => { if (q.kind === "path" || (q.kind === "text" && !q.icon)) return false; const at = map(q.at); return Math.hypot(at[0] - x, at[1] - y) < 8; })) return; g2.beginPath(); g2.arc(x, y, 7, 0, 7); g2.fillStyle = hex(d.color); g2.fill(); g2.lineWidth = 2; g2.strokeStyle = hex("paper"); g2.stroke(); }); };
		return Object.assign(me, {
			pic, canvas, said, unmap, map: (p: Vec) => cam.map(p),
			/** New settings: stand where the coming run fits. */
			aim: () => { far = sim.ahead(pic); lines = 0; said.style.minHeight = ""; },
			paint: () => { camera(); fitCanvas(canvas, g2, cam.W, cam.H); const taken = backdrop(); const shapes = sim.frame(pic); if (sim.fixed(pic)) { const next = grow(far, keepsIn(shapes, view)); if (next.x[0]! < far.x[0]! || next.x[1]! > far.x[1]! || next.y[0]! < far.y[0]! || next.y[1]! > far.y[1]!) { far = next; dirty = true; } } paintShapes(shapes); paintHandles(shapes); for (const d of handles) { const at = sim.handle(d); if (!at) continue; const [x, y] = cam.map(at); taken.push([x - 13, y - 13, x + 13, y + 13]); } paintWords(shapes, taken); },
		});
	};
	const stages = spec.pictures.filter((x) => x.draw).map((pic, i) => { const first = pic === spec.pictures[0]; const c = first ? canvas : h("canvas", { role: "img", "aria-label": pic.title || `Picture ${i + 1}` }); if (!first) extra.insertBefore(h("section", { className: "stage" }, ...(pic.title ? [h("h2", {}, pic.title)] : []), c), extra.querySelector(".graph")); const made = stage(pic, c, first ? spec.drags : []); c.after(made.said); return made; });
	const front = stages.find((x) => x.canvas === canvas); const deep = !!front?.pic.three;
	const paintGraph = (item: (typeof graphs)[number]) => {
		const { g, c, ctx: x } = item; const w = c.clientWidth || 300, ht = 170, L = 44, B = 34, T = 8, R = 10; fitCanvas(c, x, w, ht); item.key.querySelectorAll("i").forEach((i) => { i.style.background = hex(i.dataset.color); });
		let xr: Vec; let data: Vec[][];
		if (g.curve) { xr = sim.resolve(g.x, "graph x") ?? [0, 10]; data = g.series.map((_, i) => Array.from({ length: 161 }, (_, k) => { const X = xr[0]! + (xr[1]! - xr[0]!) * k / 160; return [X, sim.sample(g, i, X)]; })); }
		else { const end = spec.duration ?? (spec.until ? Math.max(1, Math.ceil(sim.t * 1.05)) : Math.max(g.seconds, sim.t)); xr = [spec.duration ? 0 : Math.max(0, end - g.seconds), end]; const k = spec.graphs.indexOf(g); const past = rows.filter((r) => r.t <= sim.t + 1e-9 && r.t >= xr[0]!); data = g.series.map((_, i) => past.map((r) => [r.t, r.v[k]![i]!])); }
		let yr = sim.resolve(g.y, "graph y"); if (!yr) { let lo = Infinity, hi = -Infinity; for (const s of data) for (const p of s) if (Number.isFinite(p[1])) { lo = Math.min(lo, p[1]!); hi = Math.max(hi, p[1]!); } if (lo > hi) { lo = 0; hi = 1; } if (lo > 0 && lo < hi * 0.5) lo = 0; const m = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1; yr = [lo === 0 ? 0 : lo - m, hi + m]; }
		const X = (v: number) => L + (v - xr[0]!) / (xr[1]! - xr[0]!) * (w - L - R), Y = (v: number) => T + (yr[1]! - v) / (yr[1]! - yr[0]!) * (ht - T - B);
		x.font = `12px ${FONT}`; x.fillStyle = hex("muted"); x.strokeStyle = hex("faint"); x.lineWidth = 1; x.beginPath(); x.textAlign = "right"; x.textBaseline = "middle"; for (const v of ticks(yr[0]!, yr[1]!, 6)) { x.moveTo(L, Y(v)); x.lineTo(w - R, Y(v)); x.fillText(tickText(v), L - 6, Y(v)); } x.stroke();
		x.textAlign = "center"; x.textBaseline = "top"; for (const v of ticks(xr[0]!, xr[1]!, w / 70)) x.fillText(tickText(v), X(v), ht - B + 5); x.fillText(g.xLabel, (L + w) / 2, ht - 14);
		x.save(); x.beginPath(); x.rect(L, T - 2, w - L - R + 2, ht - T - B + 4); x.clip(); x.lineWidth = 2; x.lineJoin = "round";
		data.forEach((s, i) => { x.strokeStyle = hex(g.series[i]!.color); x.beginPath(); let pen = false; for (const p of s) { if (!Number.isFinite(p[1])) { pen = false; continue; } if (pen) x.lineTo(X(p[0]!), Y(p[1]!)); else x.moveTo(X(p[0]!), Y(p[1]!)); pen = true; } x.stroke(); });
		const spot = (px: number, py: number, color: string) => { x.beginPath(); x.arc(px, py, 5, 0, 7); x.fillStyle = hex(color); x.fill(); x.lineWidth = 2; x.strokeStyle = hex("paper"); x.stroke(); };
		if (!g.curve) data.forEach((s, i) => { const p = s.at(-1); if (p && Number.isFinite(p[1])) spot(X(p[0]!), Y(p[1]!), g.series[i]!.color); }); const m = sim.marker(g); if (m) spot(X(m[0]!), Y(m[1]!), "ink"); x.restore();
		if (item.hover !== null && data[0]!.length) { const v = xr[0]! + (item.hover - L) / (w - L - R) * (xr[1]! - xr[0]!); if (v >= xr[0]! && v <= xr[1]!) { const near = data.map((s) => s.reduce((a, b) => Math.abs(b[0]! - v) < Math.abs(a[0]! - v) ? b : a)); const px = X(near[0]![0]!); x.strokeStyle = hex("gray"); x.lineWidth = 1; x.beginPath(); x.moveTo(px, T); x.lineTo(px, ht - B); x.stroke(); const lines = near.map((p, i) => `${g.series.length > 1 ? `${g.series[i]!.name}: ` : ""}${format(p[1])}`); x.font = `550 12px ${FONT}`; const bw = Math.max(...lines.map((s) => x.measureText(s).width)) + 16; const bx = Math.min(w - bw - 2, Math.max(L, px + 8)); x.fillStyle = hex("paper"); x.strokeStyle = hex("faint"); x.beginPath(); x.roundRect(bx, T, bw, lines.length * 16 + 10, 8); x.fill(); x.stroke(); x.fillStyle = hex("ink"); x.textAlign = "left"; x.textBaseline = "top"; lines.forEach((s, i) => x.fillText(s, bx + 8, T + 6 + i * 16)); } }
	};
	const paint = () => {
		// The script may move its own controls, and a control may appear only in some settings.
		const now = JSON.stringify(sim.p); if (now !== known) { known = now; for (const f of sync) f(); }
		if (aimed) { aimed = false; for (const x of stages) x.aim(); }
		guard(() => { for (const x of stages) x.paint(); for (const x of graphs) paintGraph(x); }); sing();
		spec.readouts.forEach((r, i) => guard(() => { const v = sim.value(r); if (typeof v === "number" && !Number.isInteger(v)) counts[i] = false; const text = format(v, r.digits ?? (/^[$€£¥₹]/.test(r.unit) && Math.abs(Number(v)) < 1000 ? 2 : counts[i] ? 0 : undefined)); if (values[i]!.dataset.v !== text) { values[i]!.dataset.v = text; const [n, unit] = money(text, r.unit); values[i]!.replaceChildren(n, /^[°%]/.test(unit) ? unit : h("small", {}, suffix(unit))); } }));
		clock.textContent = `${sim.t.toFixed(1)} s`; const total = spec.duration && scrub === null && !sim.done ? Math.max(snaps.length - 1, Math.round(spec.duration * 30)) : snaps.length - 1; slider.max = String(Math.max(total, 1)); slider.value = String(scrub ?? snaps.length - 1); slider.disabled = !keep; slider.style.setProperty("--at", `${Number(slider.value) / Number(slider.max) * 100}%`); slider.setAttribute("aria-valuetext", `${sim.t.toFixed(1)} seconds`);
	};
	// ── telling the learner's host page ─────────────────────────────────────
	const tell = (wait: number) => { clearTimeout(report); report = window.setTimeout(() => { if (failed || (!spec.controls.length && !spec.readouts.length)) return; try { const result = spec.readouts.map((r) => `${r.label}: ${amount(format(sim.value(r), r.digits), r.unit)}`).join("; "); canvas.setAttribute("aria-label", [spec.about || "Simulation", result].filter(Boolean).join(". ")); host()?.reportObservation?.({ parameters: sim.settings(), result: (sim.animated ? `At ${sim.t.toFixed(1)} s. ` : "") + result }); } catch { /* the error is already shown */ } }, wait); };

	// ── pointer and keyboard ────────────────────────────────────────────────
	const place = (e: PointerEvent): [number, number] => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
	const under = (x: number, y: number) => { let best: Drag | null = null, d = 30; for (const q of spec.drags) { const p = front && guard(() => { const at = sim.handle(q); return at && front.map(at); }); if (p) { const n = Math.hypot(p[0] - x, p[1] - y); if (n < d) { d = n; best = q; } } } return best; };
	let orbit: [number, number] | null = null; const move = (d: Drag, x: number, y: number) => { resume(); guard(() => { const before = { ...sim.p }; sim.drag(d, x, y); const changed = Object.keys(before).filter((k) => before[k] !== sim.p[k]); if (changed.some((k) => sim.startsFrom.has(k))) restart(); }); for (const f of sync) f(); dirty = true; tell(700); };
	canvas.addEventListener("pointerdown", (e) => { const [x, y] = place(e); grabbed = under(x, y); if (grabbed) { focusHandle = spec.drags.indexOf(grabbed); if (playing) { playing = false; paintButton(); } } else if (deep) orbit = [x, y]; else return; canvas.setPointerCapture(e.pointerId); canvas.classList.add("grabbing"); e.preventDefault(); canvas.focus({ preventScroll: true }); dirty = true; });
	canvas.addEventListener("touchstart", (e) => { const b = canvas.getBoundingClientRect(), q = e.touches[0]!; if (deep || under(q.clientX - b.left, q.clientY - b.top)) e.preventDefault(); }, { passive: false });
	canvas.addEventListener("pointermove", (e) => { const [x, y] = place(e); if (!front) return; if (grabbed) move(grabbed, ...front.unmap(x, y)); else if (orbit) { front.yaw += (x - orbit[0]) * 0.008; front.pitch = Math.min(1.5, Math.max(-0.2, front.pitch + (y - orbit[1]) * 0.008)); orbit = [x, y]; dirty = true; } else canvas.classList.toggle("grab", deep || !!under(x, y)); });
	const drop = () => { const had = grabbed; grabbed = null; orbit = null; canvas.classList.remove("grabbing"); dirty = true; if (had && wanted) play(true); }; canvas.addEventListener("pointerup", drop); canvas.addEventListener("pointercancel", drop);
	canvas.addEventListener("focus", () => { dirty = true; }); canvas.addEventListener("blur", () => { dirty = true; });
	canvas.addEventListener("keydown", (e) => { const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]; const d = spec.drags[focusHandle]; if (e.key === " " && sim.animated) { play(!playing); e.preventDefault(); } else if (dir && d) { const p = guard(() => sim.handle(d)); const view = sim.bounds(); if (p) move(d, p[0]! + dir[0] * (view.x[1]! - view.x[0]!) / 50, p[1]! + dir[1] * (view.y[1]! - view.y[0]!) / 50); e.preventDefault(); } else if (dir && front && deep) { front.yaw += dir[0] * 0.1; front.pitch = Math.min(1.5, Math.max(-0.2, front.pitch + dir[1] * 0.1)); dirty = true; e.preventDefault(); } });
	for (const x of graphs) { x.c.addEventListener("pointermove", (e) => { x.hover = e.offsetX; dirty = true; }); x.c.addEventListener("pointerleave", () => { x.hover = null; dirty = true; }); }
	addEventListener("message", (e) => { if (e.source !== parent || e.data?.type !== "cognera-theme") return; dark = !!e.data.dark; root.dataset.theme = dark ? "dark" : "light"; dirty = true; });
	new ResizeObserver(() => { dirty = true; }).observe(app); new IntersectionObserver((e) => { visible = e.at(-1)!.isIntersecting; last = 0; }).observe(app);

	// ── the loop ────────────────────────────────────────────────────────────
	const loop = (now: number) => {
		requestAnimationFrame(loop); if (!visible) { if (audio) sing(); return; }
		if (playing && sim.animated) {
			const real = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now; owed += real * speed; const start = performance.now();
			guard(() => { while (owed >= spec.dt && !sim.done) { sim.tick(); record(); owed -= spec.dt; if (performance.now() - start > 24) { owed = 0; break; } } }); dirty = true;
			if (sim.done) { playing = false; wanted = false; paintButton(); tell(50); }
		} else if (audio && !dirty) sing();
		if (dirty) { dirty = false; paint(); }
	};
	restart(); if (spec.asks.length) askNext(0); else if (sim.animated && spec.autoplay && !quiet) play(true); paint(); tell(300); requestAnimationFrame(loop);
	(window as any).__simulation = { sim, check: () => checkSim(raw) };
}
void SERIES;

let used = false, fitted: Record<string, unknown> | null = null;
/** Set by the builder when its checks found that the author's view was much larger than the drawing. */
(window as any).simView = (view: Record<string, unknown>) => { fitted = view; };
(window as any).sim = (raw: unknown) => {
	if (used) throw new Error("Call sim({...}) only once"); used = true;
	if (fitted && raw && typeof raw === "object") raw = { ...raw, view: { ...(raw as any).view, ...fitted } };
	const start = () => mount(raw); if (document.readyState === "loading" && !document.body) addEventListener("DOMContentLoaded", start); else start();
};
(window as any).sim.shared = share;
