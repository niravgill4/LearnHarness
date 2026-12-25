/**
 * The page side of the simulation engine: canvas, transport, controls,
 * readouts, graphs and guided steps. The author's script never touches it.
 */
import { Sim, format, SERIES, type Control, type Drag, type Graph, type Value, share } from "./model.ts";
import type { Shape, Vec } from "./shapes.ts";
import { checkSim } from "./check.ts";

const LIGHT: Record<string, string> = { blue: "#2a78d6", orange: "#eb6834", teal: "#1baf7a", yellow: "#eda100", pink: "#e87ba4", green: "#008300", purple: "#4a3aa7", red: "#e34948", ink: "#13231a", muted: "#52635a", gray: "#7c8a82", grey: "#7c8a82", faint: "#dde6de", accent: "#14744a", white: "#ffffff", black: "#13231a", paper: "#ffffff" };
const DARK: Record<string, string> = { blue: "#3987e5", orange: "#d95926", teal: "#199e70", yellow: "#c98500", pink: "#d55181", green: "#1f9a3d", purple: "#9085e9", red: "#e66767", ink: "#edf3ee", muted: "#a3b2a8", gray: "#8b9a91", grey: "#8b9a91", faint: "#2c3831", accent: "#7fd3a3", white: "#edf3ee", black: "#edf3ee", paper: "#131a16" };
const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';

const CSS = `
:root{color-scheme:light;--paper:#fff;--soft:#f1f6f1;--edge:#dde6de;--ink:#13231a;--muted:#52635a;--accent:#14744a;--accent-ink:#fff;--hover:#e3e8e3;--error:#b23a26}
:root[data-theme=dark]{color-scheme:dark;--paper:#131a16;--soft:#1c2520;--edge:#2c3831;--ink:#edf3ee;--muted:#a3b2a8;--accent:#7fd3a3;--accent-ink:#0e1a13;--hover:#26312b;--error:#f0937f}
*{box-sizing:border-box}html,body{margin:0;background:var(--paper)}body{color:var(--ink);font:400 15px/1.45 ${FONT};-webkit-font-smoothing:antialiased}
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
.field{display:grid;gap:2px;min-width:0}.field .top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.field label,.legend{font-weight:550}.field output{font-variant-numeric:tabular-nums;color:var(--muted)}
.row{display:flex;flex-wrap:wrap;gap:6px}.row button{min-height:44px;padding:0 14px}
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:44px;margin:0;background:none;cursor:pointer;touch-action:pan-y}
input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:9px;background:linear-gradient(var(--accent),var(--accent)) 0/var(--at,50%) 100% no-repeat,var(--edge)}
input[type=range]::-moz-range-track{height:6px;border-radius:9px;background:var(--edge)}input[type=range]::-moz-range-progress{height:6px;border-radius:9px;background:var(--accent)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:22px;height:22px;margin-top:-8px;border-radius:50%;background:var(--paper);border:2px solid var(--accent);box-shadow:0 1px 3px #0003;transition:transform .12s}
input[type=range]::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:var(--paper);border:2px solid var(--accent)}input[type=range]:active::-webkit-slider-thumb{transform:scale(1.15)}
.check{display:flex;gap:10px;align-items:center;min-height:44px;font-weight:550;cursor:pointer}.check input{width:20px;height:20px;accent-color:var(--accent)}
.guide{background:var(--soft);border-radius:14px;padding:12px 12px 12px 16px;display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center}.guide b{font-weight:620}.guide .row{align-items:center;margin-left:auto;flex-wrap:nowrap}.guide .n{color:var(--muted);font-size:13px;margin-right:6px;white-space:nowrap}.guide p{flex:1 1 280px;min-height:2.9em;display:grid;align-content:center}.guide button{background:var(--paper)}
.graphs{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))}.graph{min-width:0}.graph h2{font-size:14px;font-weight:600;margin:0 0 4px}.key{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px;color:var(--muted);margin-bottom:4px}.key i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:middle}.graph canvas{width:100%;display:block}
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
	let playing = false, wanted = false, speed = spec.speed, visible = true, last = 0, owed = 0, failed = false, dirty = true;
	type Snap = { t: number; s: any; p: Record<string, any> }; let snaps: Snap[] = [], keep = true, scrub: number | null = null;
	const rows: { t: number; v: number[][] }[] = []; let sampled = -1;
	const guard = <T,>(f: () => T): T | undefined => { try { return f(); } catch (e) { if (!failed) { failed = true; playing = false; const m = e instanceof Error ? e.message : String(e); note.textContent = "The simulation stopped because of an error in its formulas. Reset it or change a control to try again."; note.hidden = false; say(m); } paintButton(); return undefined; } };
	const record = () => {
		if (sampled >= 0 && sim.t - sampled < 1 / 30 - 1e-9 && !sim.done) return; sampled = sim.t;
		if (keep) { try { const s = structuredClone(sim.s); if (!snaps.length && JSON.stringify(s).length > 60_000) keep = false; else snaps.push({ t: sim.t, s, p: { ...sim.p } }); } catch { keep = false; } if (!keep) snaps = []; if (snaps.length > 1800) snaps.splice(0, 300); }
		rows.push({ t: sim.t, v: spec.graphs.map((g) => g.curve ? [] : g.series.map((_, i) => sim.sample(g, i))) }); if (rows.length > 3600) rows.splice(0, 600);
	};
	const restart = (fresh = false) => { failed = false; note.hidden = true; snaps = []; rows.length = 0; sampled = -1; keep = true; scrub = null; owed = 0; guard(() => { sim.reset(fresh && sim.usesRandom ? (Math.floor(performance.now() * 1000) | 1) : sim.seed); record(); }); dirty = true; paintButton(); };
	/** Leaving the past: continue from the moment the learner scrubbed to. */
	const resume = () => { if (scrub === null) return; const snap = snaps[scrub]; if (snap) { snaps.length = scrub + 1; while (rows.length && rows.at(-1)!.t > snap.t + 1e-9) rows.pop(); for (const list of sim.trails.values()) while (list.length && list.at(-1)!.t > snap.t + 1e-9) list.pop(); sim.done = false; sampled = snap.t; } scrub = null; };
	const play = (on: boolean) => { wanted = on; if (on && failed) restart(); if (on && sim.done && scrub === null) restart(true); if (on) resume(); playing = on; last = 0; paintButton(); };

	// ── controls ────────────────────────────────────────────────────────────
	const sync: (() => void)[] = []; let report = 0;
	const touched = (again: boolean) => { dirty = true; if (failed || (again && (sim.t > 0 || scrub !== null)) || again) { restart(); if (wanted) playing = true; } else if (scrub !== null) resume(); tell(700); paintButton(); };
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
		const f = () => { const v = sim.p[c.id] as number; input.value = String(v); input.style.setProperty("--at", `${(v - c.min) / (c.max - c.min) * 100}%`); const text = format(v, digits) + suffix(c.unit); out.textContent = text; input.setAttribute("aria-valuetext", text); }; f(); sync.push(f);
		return h("div", { className: "field" }, h("div", { className: "top" }, h("label", { htmlFor: id }, c.label), out), input);
	};

	// ── layout ──────────────────────────────────────────────────────────────
	const canvas = h("canvas", { tabIndex: 0, role: "img" }); const g2 = canvas.getContext("2d")!; const note = h("p", { className: "fail", hidden: true, role: "status" });
	const playButton = h("button", { type: "button", className: "primary", onclick: () => play(!playing) }); const resetButton = h("button", { type: "button", onclick: () => { restart(true); play(!quiet && spec.autoplay); tell(700); } }, "Reset");
	const slider = h("input", { type: "range", min: "0", max: "0", step: "1", value: "0", "aria-label": "Time", oninput: () => { playing = false; wanted = false; scrub = Number(slider.value); const snap = snaps[scrub]; if (snap) { sim.s = structuredClone(snap.s); sim.t = snap.t; Object.assign(sim.p, snap.p); for (const f of sync) f(); } if (scrub === snaps.length - 1) scrub = null; dirty = true; paintButton(); tell(900); } }); const clock = h("output");
	const speeds = [0.25, 0.5, 1, 2]; const pace = h("button", { type: "button", "aria-label": "Playback speed", onclick: () => { const r = speed / spec.speed; speed = spec.speed * speeds[(speeds.indexOf(r) + 1) % speeds.length]!; pace.textContent = `${speed / spec.speed}×`; } }, "1×");
	const bar = h("div", { className: "bar" }, playButton, resetButton, h("div", { className: "time" }, slider, clock), pace);
	function paintButton() { const over = sim.done && scrub === null; playButton.innerHTML = playing ? `${ICON.pause}Pause` : `${ICON.play}${over ? "Replay" : "Play"}`; }
	const values = spec.readouts.map(() => h("dd")); const out = h("dl", { className: "out" }, ...spec.readouts.map((r, i) => h("div", {}, h("dt", {}, r.label), values[i]!))); out.style.margin = "0";
	const presets = spec.presets.length ? [h("div", { className: "field", role: "group", "aria-label": "Try" }, h("span", { className: "legend" }, "Try"), h("div", { className: "row" }, ...spec.presets.map((x) => h("button", { type: "button", onclick: () => { glide(x.set); if (sim.animated && !quiet) play(true); } }, x.name))))] : [];
	const panel = h("div", { className: "controls" }, ...presets, ...spec.controls.map(field));
	const graphs = spec.graphs.map((g) => { const c = h("canvas", { role: "img", "aria-label": `Graph: ${g.title}` }); const key = h("div", { className: "key" }, ...(g.series.length > 1 ? g.series.map((s) => { const i = h("i"); i.dataset.color = s.color; return h("span", {}, i, s.name); }) : [])); return { g, c, ctx: c.getContext("2d")!, key, el: h("section", { className: "graph" }, h("h2", {}, g.title), key, c), hover: null as number | null }; });
	const guide = h("section", { className: "guide", "aria-label": "Guided steps" }); let at = 0;
	const showStep = (i: number, apply: boolean) => {
		at = i; const s = spec.steps[i]!; guide.replaceChildren(h("p", { "aria-live": "polite" }, ...(s.title ? [h("b", {}, s.title)] : []), h("span", {}, s.say)), h("div", { className: "row" }, h("span", { className: "n" }, `${i + 1} of ${spec.steps.length}`), h("button", { type: "button", disabled: i === 0, onclick: () => showStep(i - 1, true) }, "Back"), h("button", { type: "button", disabled: i === spec.steps.length - 1, onclick: () => showStep(i + 1, true) }, "Next")));
		if (!apply) return; if (Object.keys(s.set).length) glide(s.set); if (s.restart) restart(); if (s.play !== undefined) play(s.play && !quiet); else if (sim.animated && !quiet && sim.done) play(true);
	};
	const hasPanel = panel.childElementCount > 0; const main = h("div", { className: "main" }, h("div", { className: "stage" }, canvas), note, ...(sim.animated ? [bar] : []), ...(spec.readouts.length ? [out] : []));
	const work = h("div", { className: `work${hasPanel ? " side" : ""}` }, main, ...(hasPanel ? [panel] : []));
	if (!spec.draw) canvas.hidden = true;
	if (spec.about) app.append(h("p", { className: "about" }, spec.about)); if (spec.steps.length) { app.append(guide); showStep(0, false); }
	app.append(work); if (graphs.length) app.append(h("div", { className: "graphs" }, ...graphs.map((x) => x.el))); if (spec.assumptions) app.append(h("p", { className: "small" }, `Simplified: ${spec.assumptions}`));

	// ── camera ──────────────────────────────────────────────────────────────
	let W = 0, H = 0, view = sim.bounds(), shown = view, yaw = -0.65, pitch = 0.42; let map: (p: Vec) => [number, number, number] = () => [0, 0, 0]; let scale = 1; const equal = () => (typeof spec.view === "object" ? spec.view.equal : undefined) !== false;
	const fitCanvas = (c: HTMLCanvasElement, x: CanvasRenderingContext2D, w: number, ht: number) => { const d = Math.min(3, devicePixelRatio || 1); if (c.width !== Math.round(w * d) || c.height !== Math.round(ht * d)) { c.width = Math.round(w * d); c.height = Math.round(ht * d); c.style.height = `${ht}px`; } x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, ht); };
	const camera = () => {
		view = sim.bounds(); const near = (a: Vec, b: Vec) => a.map((n, i) => Math.abs(b[i]! - n) < Math.abs(b[1]! - b[0]!) * 1e-3 ? b[i]! : n + (b[i]! - n) * 0.18);
		const moved = quiet || !playing ? view : { x: near(shown.x, view.x), y: near(shown.y, view.y), ...(view.z ? { z: near(shown.z ?? view.z, view.z) } : {}) }; if (moved.x.some((n, i) => n !== view.x[i]) || moved.y.some((n, i) => n !== view.y[i])) dirty = true; shown = moved;
		W = canvas.clientWidth || 600; const wx = shown.x[1]! - shown.x[0]!, wy = shown.y[1]! - shown.y[0]!; const forced = typeof spec.view === "object" && Number(spec.view.height); H = Math.round(Math.min(Math.max(forced || (spec.three ? W * 0.68 : equal() ? W * wy / wx : W * 0.56), 200), Math.min(W * 1.1, 460)));
		if (spec.three) {
			const c = [shown.x, shown.y, shown.z!].map((r) => (r[0]! + r[1]!) / 2); const R = Math.hypot(wx, wy, shown.z![1]! - shown.z![0]!) / 2; const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
			map = (p) => { const x = p[0]! - c[0]!, y = p[1]! - c[1]!, z = (p[2] ?? 0) - c[2]!; const a = x * cy - y * sy, b = x * sy + y * cy; const depth = b * cp - z * sp; const k = 1 / (1 + depth / (R * 5)); return [W / 2 + mx + a * scale * k, H / 2 + my - (b * sp + z * cp) * scale * k, depth]; };
			let mx = 0, my = 0; scale = 1; const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => map([shown.x[i & 1]!, shown.y[(i >> 1) & 1]!, shown.z![i >> 2]!])); const span = [0, 1].map((k) => [Math.min(...corners.map((q) => q[k]!)), Math.max(...corners.map((q) => q[k]!))] as const); scale = Math.min((W - 48) / (span[0]![1] - span[0]![0]), (H - 40) / (span[1]![1] - span[1]![0])); mx = (W / 2 - (span[0]![0] + span[0]![1]) / 2) * scale; my = (H / 2 - (span[1]![0] + span[1]![1]) / 2) * scale;
		} else {
			const pad = spec.view?.axes === false ? 0 : 26; const sx = (W - pad) / wx, sy = (H - pad) / wy; const e = equal(); scale = Math.min(sx, sy); const kx = e ? scale : sx, ky = e ? scale : sy; const cx = (shown.x[0]! + shown.x[1]!) / 2, cy = (shown.y[0]! + shown.y[1]!) / 2; const ox = pad + (W - pad) / 2, oy = (H - pad) / 2;
			map = (p) => [ox + (p[0]! - cx) * kx, oy - (p[1]! - cy) * ky, 0]; if (!e) scale = Math.sqrt(sx * sy);
		}
	};
	const unmap = (px: number, py: number): [number, number] => { const a = map([0, 0]), b = map([1, 1]); return [(px - a[0]) / (b[0] - a[0]), (py - a[1]) / (b[1] - a[1])]; };

	// ── painting ────────────────────────────────────────────────────────────
	const shadeOf = (c: string, k: number) => { const m = /^#(..)(..)(..)$/.exec(c); if (!m) return c; const to = dark ? 20 : 255; return `rgb(${m.slice(1).map((x) => { const n = parseInt(x, 16); return Math.round(k >= 1 ? n : dark ? n * k + to * (1 - k) : n * (0.35 + 0.65 * k)); }).join(",")})`; };
	const backdrop = () => {
		g2.fillStyle = hex("paper"); g2.fillRect(0, 0, W, H); g2.font = `12px ${FONT}`; g2.lineWidth = 1; if (spec.view?.axes === false) return;
		if (spec.three) { const z0 = shown.z![0]!; g2.strokeStyle = hex("faint"); g2.beginPath(); for (const x of ticks(shown.x[0]!, shown.x[1]!, 8)) { const a = map([x, shown.y[0]!, z0]), b = map([x, shown.y[1]!, z0]); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); } for (const y of ticks(shown.y[0]!, shown.y[1]!, 8)) { const a = map([shown.x[0]!, y, z0]), b = map([shown.x[1]!, y, z0]); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); } g2.stroke();
			g2.fillStyle = hex("muted"); g2.textAlign = "center"; for (const [n, p] of [[spec.view.xLabel ?? "x", [shown.x[1]!, shown.y[0]!, z0]], [spec.view.yLabel ?? "y", [shown.x[0]!, shown.y[1]!, z0]], [spec.view.zLabel ?? "z", [shown.x[0]!, shown.y[0]!, shown.z![1]!]]] as [string, Vec][]) { const a = map(p); g2.fillText(n, a[0], a[1] - 6); } const a = map([shown.x[0]!, shown.y[0]!, z0]), b = map([shown.x[0]!, shown.y[0]!, shown.z![1]!]); g2.strokeStyle = hex("gray"); g2.beginPath(); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); g2.stroke(); return; }
		const [x0, y0] = unmap(26, H - 26), [x1, y1] = unmap(W, 0); const grid = spec.view?.grid !== false; g2.fillStyle = hex("muted"); g2.strokeStyle = hex("faint"); g2.beginPath();
		g2.textAlign = "center"; g2.textBaseline = "top"; const xl = spec.view?.xLabel, yl = spec.view?.yLabel; const xw = xl ? g2.measureText(xl).width + 14 : 0; const yw = yl ? 18 : 0;
		for (const x of ticks(x0, x1, W / 58)) { const [a] = map([x, 0]); if (grid) { g2.moveTo(a, 0); g2.lineTo(a, H - 26); } if (a > 34 && a < W - 8 - xw) g2.fillText(tickText(x), a, H - 18); }
		g2.textBaseline = "middle"; g2.textAlign = "left"; const ys = ticks(y0, y1, H / 46); for (const y of ys) { const b = map([0, y])[1]; if (grid) { g2.moveTo(26, b); g2.lineTo(W, b); } } g2.stroke();
		g2.strokeStyle = hex("gray"); g2.beginPath(); if (y0 < 0 && y1 > 0) { const b = map([0, 0])[1]; g2.moveTo(26, b); g2.lineTo(W, b); } if (x0 < 0 && x1 > 0) { const a = map([0, 0])[0]; g2.moveTo(a, 0); g2.lineTo(a, H - 26); } g2.globalAlpha = 0.55; g2.stroke(); g2.globalAlpha = 1;
		for (const y of ys) { const b = map([0, y])[1]; if (b > 10 + yw && b < H - 30) { const s = tickText(y); g2.strokeStyle = hex("paper"); g2.lineWidth = 4; g2.strokeText(s, 2, b); g2.fillText(s, 2, b); } }
		if (xl) { g2.textAlign = "right"; g2.textBaseline = "top"; g2.fillText(xl, W - 4, H - 18); } if (yl) { g2.textAlign = "left"; g2.strokeStyle = hex("paper"); g2.lineWidth = 4; g2.strokeText(yl, 2, 4); g2.fillText(yl, 2, 4); }
	};
	const paintShapes = (shapes: Shape[]) => {
		const boxes: [number, number, number, number][] = []; type Item = { q: Shape; z: number; pts: [number, number, number][] };
		let items: Item[] = shapes.map((q) => { const pts = (q.kind === "path" ? q.pts : [q.at]).map(map); return { q, pts, z: pts.reduce((a, b) => a + b[2], 0) / pts.length }; });
		if (spec.three) items = items.filter((i) => i.q.kind !== "text").sort((a, b) => b.z - a.z).concat(items.filter((i) => i.q.kind === "text")); else items = items.filter((i) => i.q.kind !== "text").concat(items.filter((i) => i.q.kind === "text"));
		g2.lineJoin = "round"; g2.lineCap = "round";
		for (const { q, pts } of items) {
			if (q.kind === "text") {
				g2.font = `550 ${q.size}px ${FONT}`; g2.textAlign = q.align; g2.textBaseline = "middle"; const w = g2.measureText(q.text).width; let x = pts[0]![0] + q.dx, y = pts[0]![1] + q.dy; const left = () => q.align === "center" ? x - w / 2 : q.align === "right" ? x - w : x;
				if (left() < 4) x += 4 - left(); if (left() + w > W - 4) x -= left() + w - W + 4; y = Math.min(H - q.size, Math.max(q.size * 0.7, y));
				for (let k = 0; k < 4 && boxes.some((b) => left() < b[2] && left() + w > b[0] && y - q.size / 2 < b[3] && y + q.size / 2 > b[1]); k++) y += q.size * 1.05; boxes.push([left(), y - q.size / 2, left() + w, y + q.size / 2]);
				g2.lineWidth = 4; g2.strokeStyle = hex("paper"); g2.strokeText(q.text, x, y); g2.fillStyle = hex(q.color); g2.fillText(q.text, x, y); continue;
			}
			g2.globalAlpha = q.opacity;
			if (q.kind === "disc") {
				const [x, y] = pts[0]!; const r = Math.max(1, q.px ? q.r : q.r * scale); g2.beginPath();
				if (!q.px && !q.ball && !equal() && !spec.three) { const e = map([q.at[0]! + q.r, q.at[1]! + q.r]); g2.ellipse(x, y, Math.max(1, Math.abs(e[0] - x)), Math.max(1, Math.abs(e[1] - y)), 0, 0, 7); } else g2.arc(x, y, r, 0, 7);
				if (q.fill) { const c = hex(q.fill); if (q.ball || (spec.three && !q.px)) { const s = g2.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r); s.addColorStop(0, "#ffffffcc"); s.addColorStop(0.25, c); s.addColorStop(1, shadeOf(c, 0.6)); g2.fillStyle = c; g2.fill(); g2.fillStyle = s; } else g2.fillStyle = c; g2.fill(); }
				if (q.stroke) { g2.strokeStyle = hex(q.stroke); g2.lineWidth = q.width; g2.stroke(); }
			} else {
				g2.beginPath(); pts.forEach((p, i) => i ? g2.lineTo(p[0], p[1]) : g2.moveTo(p[0], p[1])); if (q.closed) g2.closePath(); g2.setLineDash(q.dash ? [7, 6] : []);
				if (q.fill) { g2.fillStyle = q.shade === undefined ? hex(q.fill) : shadeOf(hex(q.fill), q.shade); g2.fill(); } if (q.stroke) { g2.strokeStyle = q.shade === undefined ? hex(q.stroke) : shadeOf(hex(q.stroke), q.shade * 0.85); g2.lineWidth = q.width; g2.stroke(); } g2.setLineDash([]);
				if (q.arrow) { const a = pts[0]!, b = pts.at(-1)!; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > 2) { const s = Math.min(7 + q.width * 1.6, l * 0.7), k = Math.atan2(b[1] - a[1], b[0] - a[0]); g2.fillStyle = hex(q.stroke); g2.beginPath(); g2.moveTo(b[0] + Math.cos(k) * 1.5, b[1] + Math.sin(k) * 1.5); g2.lineTo(b[0] - s * Math.cos(k - 0.42), b[1] - s * Math.sin(k - 0.42)); g2.lineTo(b[0] - s * Math.cos(k + 0.42), b[1] - s * Math.sin(k + 0.42)); g2.fill(); } }
			}
			g2.globalAlpha = 1;
		}
	};
	let grabbed: Drag | null = null, focusHandle = 0;
	const paintHandles = (shapes: Shape[]) => { spec.drags.forEach((d, i) => { const [x, y] = map(sim.handle(d)); const active = grabbed === d || (document.activeElement === canvas && focusHandle === i); g2.beginPath(); g2.arc(x, y, active ? 21 : 18, 0, 7); g2.strokeStyle = hex(d.color); g2.globalAlpha = 0.28; g2.lineWidth = active ? 8 : 5; g2.stroke(); g2.globalAlpha = 1; if (shapes.some((q) => { if (q.kind !== "disc") return false; const at = map(q.at); return Math.hypot(at[0] - x, at[1] - y) < 4; })) return; g2.beginPath(); g2.arc(x, y, 7, 0, 7); g2.fillStyle = hex(d.color); g2.fill(); g2.lineWidth = 2; g2.strokeStyle = hex("paper"); g2.stroke(); }); };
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
		guard(() => { if (spec.draw) { camera(); fitCanvas(canvas, g2, W, H); backdrop(); const shapes = sim.frame(); paintShapes(shapes); paintHandles(shapes); } for (const x of graphs) paintGraph(x); });
		spec.readouts.forEach((r, i) => guard(() => { const v = sim.value(r); const text = format(v, r.digits); if (values[i]!.dataset.v !== text) { values[i]!.dataset.v = text; values[i]!.replaceChildren(text, /^[°%]/.test(r.unit) ? r.unit : h("small", {}, suffix(r.unit))); } }));
		clock.textContent = `${sim.t.toFixed(1)} s`; const total = spec.duration && scrub === null && !sim.done ? Math.max(snaps.length - 1, Math.round(spec.duration * 30)) : snaps.length - 1; slider.max = String(Math.max(total, 1)); slider.value = String(scrub ?? snaps.length - 1); slider.disabled = !keep; slider.style.setProperty("--at", `${Number(slider.value) / Number(slider.max) * 100}%`); slider.setAttribute("aria-valuetext", `${sim.t.toFixed(1)} seconds`);
	};
	// ── telling the learner's host page ─────────────────────────────────────
	const tell = (wait: number) => { clearTimeout(report); report = window.setTimeout(() => { if (failed || (!spec.controls.length && !spec.readouts.length)) return; try { const result = spec.readouts.map((r) => `${r.label}: ${format(sim.value(r), r.digits)}${suffix(r.unit)}`).join("; "); canvas.setAttribute("aria-label", [spec.about || "Simulation", result].filter(Boolean).join(". ")); host()?.reportObservation?.({ parameters: sim.settings(), result: (sim.animated ? `At ${sim.t.toFixed(1)} s. ` : "") + result }); } catch { /* the error is already shown */ } }, wait); };

	// ── pointer and keyboard ────────────────────────────────────────────────
	const place = (e: PointerEvent): [number, number] => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
	const under = (x: number, y: number) => { let best: Drag | null = null, d = 30; for (const q of spec.drags) { const p = guard(() => map(sim.handle(q))); if (p) { const n = Math.hypot(p[0] - x, p[1] - y); if (n < d) { d = n; best = q; } } } return best; };
	let orbit: [number, number] | null = null; const move = (d: Drag, x: number, y: number) => { resume(); guard(() => { const before = { ...sim.p }; sim.drag(d, x, y); const changed = Object.keys(before).filter((k) => before[k] !== sim.p[k]); if (changed.some((k) => sim.startsFrom.has(k))) restart(); }); for (const f of sync) f(); dirty = true; tell(700); };
	canvas.addEventListener("pointerdown", (e) => { const [x, y] = place(e); grabbed = under(x, y); if (grabbed) { focusHandle = spec.drags.indexOf(grabbed); if (playing) { playing = false; paintButton(); } } else if (spec.three) orbit = [x, y]; else return; canvas.setPointerCapture(e.pointerId); canvas.classList.add("grabbing"); e.preventDefault(); canvas.focus({ preventScroll: true }); dirty = true; });
	canvas.addEventListener("touchstart", (e) => { const b = canvas.getBoundingClientRect(), q = e.touches[0]!; if (spec.three || under(q.clientX - b.left, q.clientY - b.top)) e.preventDefault(); }, { passive: false });
	canvas.addEventListener("pointermove", (e) => { const [x, y] = place(e); if (grabbed) move(grabbed, ...unmap(x, y)); else if (orbit) { yaw += (x - orbit[0]) * 0.008; pitch = Math.min(1.5, Math.max(-0.2, pitch + (y - orbit[1]) * 0.008)); orbit = [x, y]; dirty = true; } else canvas.classList.toggle("grab", spec.three || !!under(x, y)); });
	const drop = () => { const had = grabbed; grabbed = null; orbit = null; canvas.classList.remove("grabbing"); dirty = true; if (had && wanted) play(true); }; canvas.addEventListener("pointerup", drop); canvas.addEventListener("pointercancel", drop);
	canvas.addEventListener("focus", () => { dirty = true; }); canvas.addEventListener("blur", () => { dirty = true; });
	canvas.addEventListener("keydown", (e) => { const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]; const d = spec.drags[focusHandle]; if (e.key === " " && sim.animated) { play(!playing); e.preventDefault(); } else if (dir && d) { const p = guard(() => sim.handle(d)); if (p) move(d, p[0]! + dir[0] * (view.x[1]! - view.x[0]!) / 50, p[1]! + dir[1] * (view.y[1]! - view.y[0]!) / 50); e.preventDefault(); } else if (dir && spec.three) { yaw += dir[0] * 0.1; pitch = Math.min(1.5, Math.max(-0.2, pitch + dir[1] * 0.1)); dirty = true; e.preventDefault(); } });
	for (const x of graphs) { x.c.addEventListener("pointermove", (e) => { x.hover = e.offsetX; dirty = true; }); x.c.addEventListener("pointerleave", () => { x.hover = null; dirty = true; }); }
	addEventListener("message", (e) => { if (e.source !== parent || e.data?.type !== "cognera-theme") return; dark = !!e.data.dark; root.dataset.theme = dark ? "dark" : "light"; dirty = true; });
	new ResizeObserver(() => { dirty = true; }).observe(app); new IntersectionObserver((e) => { visible = e.at(-1)!.isIntersecting; last = 0; }).observe(app);

	// ── the loop ────────────────────────────────────────────────────────────
	const loop = (now: number) => {
		requestAnimationFrame(loop); if (!visible) return;
		if (playing && sim.animated) {
			const real = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now; owed += real * speed; const start = performance.now();
			guard(() => { while (owed >= spec.dt && !sim.done) { sim.tick(); record(); owed -= spec.dt; if (performance.now() - start > 24) { owed = 0; break; } } }); dirty = true;
			if (sim.done) { playing = false; wanted = false; paintButton(); tell(50); }
		}
		if (dirty) { dirty = false; paint(); }
	};
	restart(); if (sim.animated && spec.autoplay && !quiet) play(true); paint(); tell(300); requestAnimationFrame(loop);
	(window as any).__simulation = { sim, check: () => checkSim(raw) };
}
void SERIES;

let used = false, widened: Record<string, unknown> | null = null;
/** Set by the builder when its checks found that the author's view was too small. */
(window as any).simView = (view: Record<string, unknown>) => { widened = view; };
(window as any).sim = (raw: unknown) => {
	if (used) throw new Error("Call sim({...}) only once"); used = true;
	if (widened && raw && typeof raw === "object") raw = { ...raw, view: { ...(raw as any).view, ...widened } };
	const start = () => mount(raw); if (document.readyState === "loading" && !document.body) addEventListener("DOMContentLoaded", start); else start();
};
(window as any).sim.shared = share;
