/**
 * Where things go in the picture, worked out without a canvas. The page paints
 * what this decides and the checker judges the same result, so a drawing that
 * can't be read is refused before a learner sees it.
 */
import type { Bounds } from "./model.ts";
import type { Shape, Vec, Words } from "./shapes.ts";

export interface Camera { W: number; H: number; scale: number; /** Both axes have the same scale. */ even: boolean; pad: number; map: (p: Vec) => [number, number, number] }
export type Box = [left: number, top: number, right: number, bottom: number];
export type Measure = (text: string, size: number) => number;

/** Room for the numbers on the axes. */
export const PAD = 28;
/** The camera stands back this far at most: beyond it, everything is too small to read. */
export const FURTHEST = 2.5;

const spanOf = (r: Vec) => r[1]! - r[0]!;

/** Height follows the author's range, so the page keeps still when the camera stands back. The other pictures stay lower than the main one. */
export function heightFor(view: any, three: boolean, b: Bounds, W: number, main = true): number {
	const forced = typeof view === "object" && Number(view.height);
	const natural = forced || (three ? W * 0.68 : typeof view === "object" && view.equal === false ? W * (main ? 0.56 : 0.26) : W * spanOf(b.y) / spanOf(b.x));
	return Math.round(Math.min(Math.max(natural, main ? 200 : 130), Math.min(W * 1.1, main ? 460 : 230)));
}

export function flatCamera(view: any, shown: Bounds, W: number, H: number): Camera {
	const pad = view?.axes === false ? 0 : PAD, sx = (W - pad) / spanOf(shown.x), sy = (H - pad) / spanOf(shown.y);
	const equal = view?.equal !== false, one = Math.min(sx, sy), kx = equal ? one : sx, ky = equal ? one : sy;
	const cx = (shown.x[0]! + shown.x[1]!) / 2, cy = (shown.y[0]! + shown.y[1]!) / 2, ox = pad + (W - pad) / 2, oy = (H - pad) / 2;
	return { W, H, pad, even: equal, scale: equal ? one : Math.sqrt(sx * sy), map: (p) => [ox + (p[0]! - cx) * kx, oy - (p[1]! - cy) * ky, 0] };
}

export function turnedCamera(shown: Bounds, W: number, H: number, yaw: number, pitch: number): Camera {
	const z = shown.z ?? [-1, 1]; const c = [shown.x, shown.y, z].map((r) => (r[0]! + r[1]!) / 2); const R = Math.hypot(spanOf(shown.x), spanOf(shown.y), spanOf(z)) / 2;
	const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch); let scale = 1, mx = 0, my = 0;
	const map = (p: Vec): [number, number, number] => { const x = p[0]! - c[0]!, y = p[1]! - c[1]!, h = (p[2] ?? 0) - c[2]!; const a = x * cy - y * sy, b = x * sy + y * cy; const depth = b * cp - h * sp; const k = 1 / (1 + depth / (R * 5)); return [W / 2 + mx + a * scale * k, H / 2 + my - (b * sp + h * cp) * scale * k, depth]; };
	const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => map([shown.x[i & 1]!, shown.y[(i >> 1) & 1]!, z[i >> 2]!])); const [across, down] = [0, 1].map((k) => [Math.min(...corners.map((q) => q[k]!)), Math.max(...corners.map((q) => q[k]!))]) as [Vec, Vec];
	scale = Math.min((W - 48) / spanOf(across), (H - 40) / spanOf(down)); mx = (W / 2 - (across[0]! + across[1]!) / 2) * scale; my = (H / 2 - (down[0]! + down[1]!) / 2) * scale;
	return { W, H, pad: 0, even: true, scale, map };
}

/** On axes with different units a circle marks a place, so it stays round and small. */
export const radius = (q: { r: number; px: boolean; fill?: string }, cam: Camera): number => q.px ? Math.max(1, q.r) : Math.max(q.fill ? 4 : 1, cam.even ? q.r * cam.scale : Math.min(30, q.r * cam.scale));

/** The part of the plane a shape covers, in view units. */
export function extent(q: Shape): Bounds {
	if (q.kind !== "path") { const r = q.kind === "disc" && !q.px ? q.r : 0; return { x: [q.at[0]! - r, q.at[0]! + r], y: [q.at[1]! - r, q.at[1]! + r] }; }
	const b: Bounds = { x: [Infinity, -Infinity], y: [Infinity, -Infinity] };
	for (const p of q.pts) { b.x = [Math.min(b.x[0]!, p[0]!), Math.max(b.x[1]!, p[0]!)]; b.y = [Math.min(b.y[0]!, p[1]!), Math.max(b.y[1]!, p[1]!)]; }
	return b;
}
/** Things that have to stay in the picture. Roads, waves and curves may run out of it. */
export const isThing = (q: Shape, b: Bounds): boolean => {
	if (q.kind === "text" || (q.kind === "path" && (q.free || q.arrow))) return false;
	const e = extent(q); return Math.max(spanOf(e.x) / spanOf(b.x), spanOf(e.y) / spanOf(b.y)) <= 0.6;
};
export function keepsIn(shapes: Shape[], b: Bounds): Bounds | null {
	let all: Bounds | null = null;
	for (const q of shapes) if (isThing(q, b)) { const e = extent(q); all = all ? grow(all, e) : e; }
	return all;
}
export const grow = (a: Bounds, b: Bounds | null): Bounds => b ? { ...a, x: [Math.min(a.x[0]!, b.x[0]!), Math.max(a.x[1]!, b.x[1]!)], y: [Math.min(a.y[0]!, b.y[0]!), Math.max(a.y[1]!, b.y[1]!)] } : a;

/** The author's range, widened for what would otherwise leave it, up to the furthest useful distance. */
export function standBack(view: Bounds, far: Bounds): Bounds {
	const one = (v: Vec, f: Vec): Vec => {
		const span = spanOf(v), slack = span * 0.02, edge = span * 0.06; let lo = f[0]! < v[0]! - slack ? f[0]! - edge : v[0]!, hi = f[1]! > v[1]! + slack ? f[1]! + edge : v[1]!;
		const over = hi - lo - span * FURTHEST; if (over > 0) { const left = v[0]! - lo, right = hi - v[1]!, all = left + right; lo += over * left / all; hi -= over * right / all; }
		return [lo, hi];
	};
	return { ...view, x: one(view.x, far.x), y: one(view.y, far.y) };
}

// ── words ───────────────────────────────────────────────────────────────────

/** Widths for the checker, which has no fonts. A little wide, so what fits here fits on the page. */
export const roughWidth: Measure = (text, size) => { let w = 0; for (const c of text) w += /[iljtf.,:;|!'()[\] ]/.test(c) ? 0.32 : /[mwMW@%]/.test(c) ? 0.88 : /[A-Z]/.test(c) ? 0.67 : c.charCodeAt(0) > 0x2e80 ? 1.05 : 0.56; return w * size; };

export interface Placed { q: Words; lines: string[]; x: number; y: number; w: number; h: number; size: number; box: Box; leader?: [number, number, number, number]; /** How much of the text a drawing runs through, 0 to 1. */ crossed: number; /** Still on its way there. */ moving: boolean }
/** Where each word stood in the last frame, so that labels don't jump about while things move. */
export type Memory = Map<string, { place: number; dx: number; dy: number }>;

const CELL = 6;
/** How much drawing there is in each small square of the canvas. */
class Ink {
	readonly cols: number; readonly rows: number; readonly cells: Float32Array;
	constructor(W: number, H: number) { this.cols = Math.ceil(W / CELL); this.rows = Math.ceil(H / CELL); this.cells = new Float32Array(this.cols * this.rows); }
	at(x: number, y: number, weight: number): void { const i = Math.floor(x / CELL), j = Math.floor(y / CELL); if (i < 0 || j < 0 || i >= this.cols || j >= this.rows) return; const k = j * this.cols + i; if (this.cells[k]! < weight) this.cells[k] = weight; }
	line(a: Vec, b: Vec, weight: number): void {
		const far = 4000; if (Math.max(Math.abs(a[0]!), Math.abs(a[1]!), Math.abs(b[0]!), Math.abs(b[1]!)) > far) return;
		const n = Math.max(1, Math.ceil(Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) / (CELL * 0.8))); for (let i = 0; i <= n; i++) this.at(a[0]! + (b[0]! - a[0]!) * i / n, a[1]! + (b[1]! - a[1]!) * i / n, weight);
	}
	fill([l, t, r, b]: Box, weight: number): void { for (let y = Math.max(0, t); y <= Math.min(this.rows * CELL - 1, b); y += CELL) for (let x = Math.max(0, l); x <= Math.min(this.cols * CELL - 1, r); x += CELL) this.at(x, y, weight); }
	under([l, t, r, b]: Box): number { let sum = 0; const i0 = Math.max(0, Math.floor(l / CELL)), i1 = Math.min(this.cols - 1, Math.floor(r / CELL)), j0 = Math.max(0, Math.floor(t / CELL)), j1 = Math.min(this.rows - 1, Math.floor(b / CELL)); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) sum += this.cells[j * this.cols + i]!; return sum / Math.max(1, j1 - j0 + 1); }
}

function inkOf(shapes: Shape[], cam: Camera, reserved: Box[]): Ink {
	const ink = new Ink(cam.W, cam.H);
	if (cam.pad) { ink.fill([0, 0, cam.pad, cam.H], 1.2); ink.fill([0, cam.H - cam.pad, cam.W, cam.H], 1.2); }
	for (const box of reserved) ink.fill(box, 1.2);
	for (const q of shapes) {
		if (q.kind === "text") { if (q.icon) { const [x, y] = cam.map(q.at); const r = q.size * 0.55; ink.fill([x - r, y - r, x + r, y + r], 2.5); } continue; }
		const strength = Math.min(1, q.opacity * 1.6);
		if (q.kind === "disc") {
			const [x, y] = cam.map(q.at); const r = radius(q, cam); if (r < 26) { ink.fill([x - r, y - r, x + r, y + r], 2 * strength); continue; }
			if (!q.stroke && !(q.fill && q.opacity > 0.4)) continue;
			const n = Math.min(90, Math.ceil(r * 7 / CELL)); for (let i = 0; i < n; i++) ink.at(x + r * Math.cos(i / n * 6.2832), y + r * Math.sin(i / n * 6.2832), 0.8 * strength); continue;
		}
		if (q.shade !== undefined) continue;
		const pts = q.pts.map(cam.map); const l = Math.min(...pts.map((p) => p[0])), r = Math.max(...pts.map((p) => p[0])), t = Math.min(...pts.map((p) => p[1])), b = Math.max(...pts.map((p) => p[1]));
		if (q.closed && q.fill && r - l < 60 && b - t < 60) { ink.fill([l, t, r, b], 2 * strength); continue; }
		if (q.closed && !q.stroke) continue;
		const weight = (q.arrow ? 1.3 : q.dash ? 0.9 : 1) * strength; let from = pts[0]!;
		for (let i = 1; i < pts.length; i++) { const to = pts[i]!; if (i < pts.length - 1 && Math.hypot(to[0] - from[0], to[1] - from[1]) < CELL) continue; ink.line(from, to, weight); from = to; }
		if (q.closed) ink.line(from, pts[0]!, weight);
	}
	return ink;
}

function wrap(text: string, size: number, room: number, measure: Measure): string[] {
	const words = text.split(/\s+/); if (words.length < 2 || measure(text, size) <= room) return [text];
	const lines: string[] = [""]; for (const w of words) { const next = lines.at(-1) ? `${lines.at(-1)} ${w}` : w; if (lines.at(-1) && lines.length < 3 && measure(next, size) > room) lines.push(w); else lines[lines.length - 1] = next; }
	return lines;
}

const SIDES: [number, number, number][] = [[0, -1, 0], [1, 0, 0.15], [-1, 0, 0.2], [0, 1, 0.25], [0.75, -0.75, 0.3], [-0.75, -0.75, 0.35], [0.75, 0.75, 0.4], [-0.75, 0.75, 0.45]];
const shared = (a: Box, b: Box, m = 0) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + m) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + m);

/**
 * Gives every word a place: next to what it names, off the drawing and off the
 * other words. The author's own spot is the first choice, so a drawing that was
 * already clear stays as it was.
 */
export function placeWords(shapes: Shape[], cam: Camera, measure: Measure, memory?: Memory, reserved: Box[] = []): Placed[] {
	const words = shapes.filter((q): q is Words => q.kind === "text" && !q.icon && !q.note); if (!words.length) return [];
	const ink = inkOf(shapes, cam, reserved); const small = cam.W < 430 ? 1 : 0; const { W, H } = cam;
	const seen = new Map<string, number>();
	const jobs = words.map((q) => {
		const size = Math.max(11, q.size - small); const lines = wrap(q.text, size, Math.max(90, W * 0.3), measure); const w = Math.max(...lines.map((s) => measure(s, size))), h = lines.length * size * 1.2;
		const options: { x: number; y: number; cost: number; tie?: [number, number] }[] = [];
		const add = (x: number, y: number, cost: number, tie?: [number, number]) => {
			const cx = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, x)), cy = Math.min(H - h / 2 - 3, Math.max(h / 2 + 3, y));
			options.push({ x: cx, y: cy, cost: cost + Math.hypot(cx - x, cy - y) / 30, tie });
		};
		if (q.near) q.near.forEach((spot, i) => {
			const [px, py] = cam.map(spot); const r = (q.gap ?? 6) + (q.reach ?? 0) * cam.scale; const inside = q.near!.length > 1 && r <= 6;
			if (inside) add(px, py, i * 0.5 + 0.05);
			for (const [ring, extra] of [[0, 0], [1, 16], [2, 36]] as const) for (const [dx, dy, bias] of SIDES) { const d = r + extra; add(px + dx * d + Math.sign(dx) * w / 2, py + dy * d + Math.sign(dy) * h / 2, i * 0.6 + bias + ring * 1.3, ring ? [px + dx * r, py + dy * r] : undefined); }
		});
		else {
			const [px, py] = cam.map(q.at); const x = q.align === "left" ? px + w / 2 : q.align === "right" ? px - w / 2 : px; add(x, py, 0);
			for (const d of [0.7, 1.3, 2.1, 3.2]) for (const [dx, dy, bias] of SIDES) add(x + dx * d * 22, py + dy * d * h, bias * 0.3 + d * 0.55);
			for (const dx of [-1, 1]) add(x + dx * (w / 2 + 8), py, 0.9);
		}
		const name = q.text.replace(/[\d.,-]+/g, "#"); const nth = seen.get(name) ?? 0; seen.set(name, nth + 1); const key = `${name}/${nth}`;
		return { q, size, lines, w, h, options, key, last: memory?.get(key), pick: -1, box: [0, 0, 0, 0] as Box };
	});
	const boxAt = (j: (typeof jobs)[number], o: { x: number; y: number }): Box => [o.x - j.w / 2, o.y - j.h / 2, o.x + j.w / 2, o.y + j.h / 2];
	// Twice: the second time every word knows where the others went.
	// Words with one fixed spot go first, because a word along a line has many good places.
	const order = [...jobs].sort((a, b) => Number(!!a.q.near) - Number(!!b.q.near));
	for (let round = 0; round < 2; round++) for (const j of order) {
		let best = Infinity; const before = j.pick;
		j.options.forEach((o, i) => {
			let cost = o.cost - (j.last?.place === i ? 0.9 : 0) - (before === i ? 0.05 : 0); if (cost >= best) return;
			const box = boxAt(j, o); cost += ink.under([box[0], box[1] + 2, box[2], box[3] - 2]) * 0.8; if (cost >= best) return;
			for (const k of jobs) if (k !== j && k.pick >= 0) { const over = shared(box, k.box, 3); if (over > 0) cost += 4 + 20 * over / Math.min(j.w * j.h, k.w * k.h); }
			if (cost < best) { best = cost; j.pick = i; }
		});
		j.box = boxAt(j, j.options[j.pick]!);
	}
	return jobs.map((j) => {
		const o = j.options[j.pick]!; let { x, y } = o; let moving = false;
		if (memory) {
			// Glide to a new place instead of jumping there.
			const first = j.options[0]!; let dx = x - first.x, dy = y - first.y;
			if (j.last) { moving = true; dx = j.last.dx + (dx - j.last.dx) * 0.2; dy = j.last.dy + (dy - j.last.dy) * 0.2; if (Math.hypot(first.x + dx - x, first.y + dy - y) < 0.5) { moving = false; dx = x - first.x; dy = y - first.y; } }
			memory.set(j.key, { place: j.pick, dx, dy }); x = first.x + dx; y = first.y + dy;
		}
		const box = boxAt(j, o); const tie = o.tie; const leader = tie ? [Math.min(box[2], Math.max(box[0], tie[0])), Math.min(box[3], Math.max(box[1], tie[1])), tie[0], tie[1]] as [number, number, number, number] : undefined;
		return { q: j.q, lines: j.lines, x, y, w: j.w, h: j.h, size: j.size, box, moving, ...(leader && Math.hypot(leader[0] - leader[2], leader[1] - leader[3]) > 9 ? { leader } : {}), crossed: Math.min(1, ink.under(box) * CELL / j.w) };
	});
}

// ── is it readable? ─────────────────────────────────────────────────────────

/** Pairs of words that still lie on top of each other, and words that a drawing hides, after the layout did its best. */
export function crowding(placed: Placed[]): string[] {
	const out: string[] = []; const q = (p: Placed) => JSON.stringify(p.q.text);
	// A line through a short word does no harm: the halo around the letters keeps it readable.
	placed.forEach((a, i) => { for (const b of placed.slice(i + 1)) if (shared(a.box, b.box) > 0.2 * Math.min(a.w * a.h, b.w * b.h)) out.push(`${q(a)} and ${q(b)} are written on top of each other`); if (a.crossed > 0.85 && a.w > 45) out.push(`${q(a)} is written over the drawing`); });
	return out;
}
