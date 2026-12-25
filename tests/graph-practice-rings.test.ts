/** The Knowledge map's practice rings, drawn by the real renderer onto a
 * recording canvas. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { parseHTML } from "linkedom";
import { DEFAULT_RENDER_SETTINGS } from "../src/core/index.ts";
import { GraphCanvasRenderer, type CanvasData } from "../components/graph-canvas.ts";

const dom = parseHTML("<html><body><canvas></canvas></body></html>");
type Arc = { x: number; y: number; r: number };
type Stroke = { color: string; width: number; dash: number[]; cap: string; arcs: Arc[]; points: [number, number][] };
const strokes: Stroke[] = [];
const texts: { text: string; y: number }[] = [];
const globals: Record<string, unknown> = {
	window: Object.assign(dom.window, { devicePixelRatio: 1 }), document: dom.document, SVGElement: dom.window.SVGElement,
	ResizeObserver: class { observe() {} disconnect() {} },
	requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
	Path2D: class {
		arcs: Arc[] = []; points: [number, number][] = [];
		arc(x: number, y: number, r: number) { this.arcs.push({ x, y, r }); }
		moveTo(x: number, y: number) { this.points.push([x, y]); }
		lineTo(x: number, y: number) { this.points.push([x, y]); }
		closePath() {}
	},
};
const saved = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => {
	for (const [key, descriptor] of saved) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
});

function context() {
	let dash: number[] = [];
	const state = { strokeStyle: "", fillStyle: "", lineWidth: 1, lineCap: "butt", stack: [] as unknown[] };
	return Object.assign(state, {
		setTransform() {}, clearRect() {}, fill() {}, beginPath() {}, arc() {}, drawImage() {},
		save() { state.stack.push({ dash, lineCap: state.lineCap, lineWidth: state.lineWidth }); },
		restore() { const prior = state.stack.pop() as { dash: number[]; lineCap: string; lineWidth: number }; dash = prior.dash; state.lineCap = prior.lineCap; state.lineWidth = prior.lineWidth; },
		setLineDash(next: number[]) { dash = next; },
		stroke(path: { arcs: Arc[]; points: [number, number][] }) { strokes.push({ color: state.strokeStyle, width: state.lineWidth, dash, cap: state.lineCap, arcs: path.arcs, points: path.points }); },
		measureText: (s: string) => ({ width: s.length }),
		fillText(text: string, _x: number, y: number) { texts.push({ text, y }); },
	});
}

const COLORS = { solved: "#111111", hints: "#222222", missed: "#333333" };
const data: CanvasData = {
	nodes: [
		{ id: "a", x: 0, y: 0, label: "Alpha" }, { id: "b", x: 100, y: 0, label: "Beta" },
		{ id: "c", x: 0, y: 100, label: "Gamma" }, { id: "d", x: 100, y: 100, label: "Delta" },
		{ id: "arg_1", x: 50, y: 50, label: "" },
	],
	edges: [{ from: "a", to: "b" }],
	clusters: [],
	colors: { node: "#000000", edge: "#999999", label: "#444444", hoverText: "#000000", clusterLightness: { ring: 42, label: 30 } },
	fontFamily: "fixture",
};
const nodeR = DEFAULT_RENDER_SETTINGS.nodeSize;

function renderer() {
	const canvas = dom.document.createElement("canvas") as unknown as HTMLCanvasElement;
	const ctx = context();
	Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 }, getContext: { value: () => ctx } });
	const noop = () => {};
	const r = new GraphCanvasRenderer(canvas, { onSelect: noop, onContext: noop, onStageClick: noop, onCameraMove: noop, onCommit: noop });
	r.setSettings({ ...DEFAULT_RENDER_SETTINGS, labelZoom: 8 }); // names show at fit zoom
	r.setData(data);
	const draw = () => { strokes.length = 0; texts.length = 0; (r as unknown as { draw(): void }).draw(); };
	const rings = () => strokes.filter((s) => s.arcs.length > 0);
	return { r, draw, rings };
}
const marks = new Map([["a", "solved"], ["b", "hints"], ["c", "missed"], ["arg_1", "missed"], ["gone", "solved"]] as const);

test("each mark is its own ring: solid, dashed or dotted, around the idea", () => {
	const { r, draw, rings } = renderer();
	draw();
	assert.equal(rings().length, 0, "no rings before results arrive");
	r.setPracticeMarks(marks, COLORS);
	draw();
	const byColor = Object.fromEntries(rings().map((s) => [s.color, s]));
	assert.deepEqual(Object.keys(byColor).sort(), Object.values(COLORS));
	const solved = byColor[COLORS.solved]!, hints = byColor[COLORS.hints]!, missed = byColor[COLORS.missed]!;
	assert.deepEqual(solved.arcs.map((a) => [a.x, a.y]), [[0, 0]]);
	assert.deepEqual(hints.arcs.map((a) => [a.x, a.y]), [[100, 0]]);
	assert.deepEqual(missed.arcs.map((a) => [a.x, a.y]), [[0, 100]], "junctions get no ring");
	for (const ring of [solved, hints, missed]) assert.ok(ring.arcs[0]!.r - ring.width / 2 > nodeR, "a gap separates the ring from the idea");
	assert.deepEqual(solved.dash, []);
	assert.ok(hints.dash[0]! > nodeR / 2, "dashes are long");
	assert.ok(missed.dash[0]! < nodeR / 10 && missed.cap === "round", "dots are round caps");
});

test("a ringed idea's name and arrows move clear of the ring", () => {
	const { r, draw } = renderer();
	draw();
	const before = Object.fromEntries(texts.map((t) => [t.text, t.y]));
	const edge = () => strokes.find((s) => s.color === data.colors.edge)!.points;
	const start = edge()[0]![0];
	r.setPracticeMarks(marks, COLORS);
	draw();
	const moved = Object.fromEntries(texts.map((t) => [t.text, t.y]));
	const ring = strokes.find((s) => s.color === COLORS.solved)!;
	const outer = ring.arcs[0]!.r + ring.width / 2;
	assert.ok(moved.Alpha! > outer);
	assert.equal(moved.Delta, before.Delta, "an unpracticed idea does not move");
	assert.equal(start, nodeR);
	assert.ok(edge()[0]![0] >= outer - 1e-9);
});

test("hidden ideas lose their rings, and clearing the marks removes them all", () => {
	const { r, draw, rings } = renderer();
	r.setPracticeMarks(marks, COLORS);
	r.setVisible(new Set(["b", "d"]));
	draw();
	assert.deepEqual(rings().map((s) => s.color), [COLORS.hints]);
	r.setPracticeMarks(null, COLORS);
	r.setVisible(null);
	draw();
	assert.equal(rings().length, 0);
});

test("new results never restart the physics or drop a pending position save", () => {
	const { r } = renderer();
	const inner = r as unknown as { sim: unknown; commitTimer: unknown; simActive: boolean };
	const sim = inner.sim, timer = setTimeout(() => {}, 1000);
	inner.commitTimer = timer;
	r.setPracticeMarks(marks, COLORS);
	assert.equal(inner.sim, sim);
	assert.equal(inner.commitTimer, timer);
	assert.equal(inner.simActive, false);
	clearTimeout(timer);
});
