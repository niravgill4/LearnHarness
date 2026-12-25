/**
 * The drawing vocabulary of a simulation. Every call records a plain shape in
 * world units; nothing here touches a canvas. The page paints the list, and
 * the checker reads the same list to prove that something visible was drawn.
 */

export type Vec = number[];
export interface Style {
	color?: string;
	fill?: string | boolean;
	width?: number;
	dash?: boolean;
	opacity?: number;
	label?: string;
	size?: number;
}
export type Shape =
	| { kind: "path"; pts: Vec[]; closed: boolean; stroke?: string; fill?: string; width: number; dash: boolean; arrow: boolean; opacity: number; shade?: number; free?: boolean }
	| { kind: "disc"; at: Vec; r: number; px: boolean; stroke?: string; fill?: string; width: number; ball: boolean; opacity: number }
	| Words;
/** Words belong to the layout, which moves them off the drawing: see layout.ts. */
export interface Words {
	kind: "text"; at: Vec; text: string; size: number; color: string; align: "left" | "center" | "right";
	/** A name for something: the places it may stand next to, best first, and how far from them. */
	near?: Vec[]; gap?: number; reach?: number;
	/** Printed under the picture instead of in it. */
	note?: boolean;
	/** A small picture made of one character. */
	icon?: boolean; flip?: boolean;
}

const MAX_SHAPES = 20_000;
const isNum = (v: unknown): v is number => typeof v === "number";

function show(value: unknown): string {
	if (typeof value === "function") return "a function";
	try { return JSON.stringify(value)?.slice(0, 60) ?? String(value); } catch { return String(value); }
}

function vec(fn: string, name: string, value: unknown): Vec {
	const v = Array.isArray(value) ? value : value && typeof value === "object" && "x" in value
		? [(value as any).x, (value as any).y, ...("z" in value ? [(value as any).z] : [])]
		: null;
	if (!v || v.length < 2 || v.length > 3 || !v.every(isNum)) throw new Error(`${fn}(): ${name} must be a point like [x, y], got ${show(value)}`);
	const bad = v.findIndex((n) => !Number.isFinite(n));
	if (bad >= 0) throw new Error(`${fn}(): ${name} has a ${"xyz"[bad]} coordinate that is ${v[bad]}. Check for division by zero or an undefined value.`);
	return v as Vec;
}
function num(fn: string, name: string, value: unknown): number {
	if (!isNum(value) || !Number.isFinite(value)) throw new Error(`${fn}(): ${name} must be a finite number, got ${show(value)}`);
	return value;
}
/** Models often write line(x1, y1, x2, y2). Fold leading number pairs into points. */
function fold(args: unknown[], points: number): unknown[] {
	const out: unknown[] = [];
	let rest = [...args];
	while (out.length < points && isNum(rest[0]) && isNum(rest[1])) { out.push([rest[0], rest[1]]); rest = rest.slice(2); }
	return [...out, ...rest];
}
/** A sentence is read once, not found in the picture: it goes under it. */
export const isSentence = (text: string): boolean => text.length > 26 || text.split(/\s+/).length > 4 || (/[.,?!;]$/.test(text) && /\s\S+\s/.test(text));
const isIcon = (text: string): boolean => /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f\p{Regional_Indicator}]{0,8}$/u.test(text);
const styleOf = (value: unknown): Style => typeof value === "string" ? { color: value } : value && typeof value === "object" ? value as Style : {};

export function createPen(shapes: Shape[], range: () => { x: Vec; y: Vec }, trails: Map<string, { t: number; p: Vec }[]>, now: () => number) {
	const push = (shape: Shape) => {
		if (shapes.length >= MAX_SHAPES) throw new Error(`draw() made more than ${MAX_SHAPES} shapes in one frame. Draw fewer.`);
		shapes.push(shape);
	};
	const paint = (o: Style, filled: boolean) => {
		const color = o.color ?? (typeof o.fill === "string" ? o.fill : "blue");
		const fill = o.fill === false ? undefined : typeof o.fill === "string" ? o.fill : o.fill === true || filled ? color : undefined;
		return { stroke: filled && !o.width ? undefined : color, fill, width: o.width ?? 2.5, dash: !!o.dash, opacity: o.opacity ?? 1 };
	};
	/** `reach` is the size of the named thing in view units, `gap` the distance to it in pixels. */
	const label = (o: Style, near: Vec[], gap = 6, reach = 0) => { if (o.label) push({ kind: "text", at: near[0]!, text: String(o.label), size: 13, color: "ink", align: "center", near, gap, reach }); };
	const share = (w: number, h: number) => { const { x, y } = range(); return Math.min(w / (x[1]! - x[0]!), h / (y[1]! - y[0]!)); };
	/** Something as big as the scene is a region or a wave, so what lies on it has to stay visible. */
	const soft = (o: Style, size: number, limit: number): Style => o.fill === undefined && o.opacity === undefined && size > limit ? { ...o, opacity: 0.16 } : o;
	const path = (fn: string, points: unknown, o: Style, closed: boolean, filled: boolean, arrow = false): Vec[] => {
		if (!Array.isArray(points)) throw new Error(`${fn}(): the first argument must be a list of points, got ${show(points)}`);
		if (points.length < 2) return [];
		const pts = points.map((p, i) => vec(fn, `point ${i}`, p)); push({ kind: "path", pts, closed, arrow, ...paint(o, filled) }); return pts;
	};
	const along = (a: Vec, b: Vec, ...parts: number[]) => parts.map((k) => a.map((n, i) => n + ((b[i] ?? 0) - n) * k));
	const middle = (pts: Vec[]) => pts[0]!.map((_, i) => (Math.min(...pts.map((p) => p[i]!)) + Math.max(...pts.map((p) => p[i]!))) / 2);
	const pen = {
		line(...args: unknown[]) { const [a, b, o] = fold(args, 2); const s = styleOf(o); const p = vec("line", "from", a), q = vec("line", "to", b); path("line", [p, q], s, false, false); label(s, along(p, q, 0.5, 0.75, 0.25, 0.95, 0.05)); },
		arrow(...args: unknown[]) { const [a, b, o] = fold(args, 2); const s = styleOf(o); const p = vec("arrow", "from", a), q = vec("arrow", "to", b); path("arrow", [p, q], s, false, false, true); label(s, along(p, q, 1, 0.6), 8); },
		path(points: unknown, o?: unknown) { const s = styleOf(o); const p = path("path", points, s, false, false); if (p.length > 1) label(s, [0.5, 1, 0].map((k) => p[Math.round(k * (p.length - 1))]!)); },
		polygon(points: unknown, o?: unknown) { const s = styleOf(o); const p = path("polygon", points, s, true, true); if (p.length > 1) { const m = middle(p); label(s, [m, [m[0]!, Math.max(...p.map((q) => q[1]!)), ...m.slice(2)], [m[0]!, Math.min(...p.map((q) => q[1]!)), ...m.slice(2)]]); } },
		rect(...args: unknown[]) {
			const [c, w, h, o] = fold(args, 1); const s = styleOf(o); const [x, y] = vec("rect", "corner", c) as [number, number];
			const W = num("rect", "width", w), H = num("rect", "height", h);
			path("rect", [[x, y], [x + W, y], [x + W, y + H], [x, y + H]], soft(s, share(Math.abs(W), Math.abs(H)), 0.3), true, true);
			// A name fits inside a large area and stands next to a small one.
			const top = [x + W / 2, Math.max(y, y + H)], low = [x + W / 2, Math.min(y, y + H)], in3 = [0.5, 0.2, 0.8].map((k) => [x + W * k, y + H / 2]); label(s, share(Math.abs(W), Math.abs(H)) > 0.12 ? [...in3, top, low] : [top, low, [x + W, y + H / 2], [x, y + H / 2]]);
		},
		circle(...args: unknown[]) {
			const [c, r, o] = fold(args, 1); const s = styleOf(o); const at = vec("circle", "center", c);
			const R = Math.abs(num("circle", "radius", r)); const outline = s.fill === undefined && (s.width !== undefined || s.dash);
			const p = paint(outline ? { ...s, fill: false } : s, !outline);
			// A large disc is a ripple or a region: draw its edge and only tint the inside.
			if (!outline && s.fill === undefined && s.opacity === undefined && at.length < 3 && share(2 * R, 2 * R) > 0.25) { push({ kind: "disc", at, r: R, px: false, ball: false, ...p, opacity: 0.12 }); p.fill = undefined; p.stroke = s.color ?? "blue"; }
			push({ kind: "disc", at, r: R, px: false, ball: false, ...p }); label(s, [at], 6, R);
		},
		ball(...args: unknown[]) {
			const [c, r, o] = fold(args, 1); const s = styleOf(o); const at = vec("ball", "center", c);
			push({ kind: "disc", at, r: Math.abs(num("ball", "radius", r)), px: false, ball: true, ...paint(s, true) }); label(s, [at], 6, Math.abs(r as number));
		},
		dot(...args: unknown[]) {
			const [c, o] = fold(args, 1); const s = styleOf(o); const at = vec("dot", "center", c); const r = s.size ?? 6;
			push({ kind: "disc", at, r: num("dot", "size", r), px: true, ball: false, ...paint(s, true) }); label(s, [at], r + 5);
		},
		text(...args: unknown[]) {
			if (typeof args[0] === "string" && args.length > 1) { const [str, ...rest] = args; const [at, o] = fold(rest, 1); args = [at, str, o]; }
			const [at, str, o] = fold(args, 1); const s = styleOf(o) as Style & { align?: "left" | "center" | "right" };
			const words = str && typeof str === "object" ? (str as any).words ?? (str as any).text ?? (str as any).label : str; if (words !== str) Object.assign(s, { ...styleOf(str), ...s });
			const said = String(words ?? "").trim(); const p = vec("text", "position", at); if (!said) return;
			if (isIcon(said)) return pen.icon(p, said, { ...s, size: Math.max(24, s.size ?? 28) });
			push({ kind: "text", at: p, text: said, size: Math.min(20, Math.max(12, s.size ?? 13)), color: s.color ?? "ink", align: s.align ?? "center", note: isSentence(said) });
		},
		note(...args: unknown[]) { const [str, o] = typeof args[0] === "string" || isNum(args[0]) ? args : args.slice(1); const said = String(str ?? "").trim(); if (said) push({ kind: "text", at: [0, 0], text: said, size: 14, color: styleOf(o).color ?? "ink", align: "left", note: true }); },
		icon(...args: unknown[]) {
			const [at, str, o] = fold(args, 1); const s = styleOf(o) as Style & { flip?: boolean }; const p = vec("icon", "position", at); const size = Math.min(72, Math.max(16, s.size ?? 32));
			push({ kind: "text", at: p, text: String(str ?? ""), size, color: s.color ?? "ink", align: "center", icon: true, flip: !!s.flip }); label(s, [p], size / 2 + 5);
		},
		spring(...args: unknown[]) {
			const [a, b, o] = fold(args, 2); const s = styleOf(o) as Style & { coils?: number; thickness?: number };
			const p = vec("spring", "from", a), q = vec("spring", "to", b); const dx = q[0]! - p[0]!, dy = q[1]! - p[1]!; const len = Math.hypot(dx, dy) || 1e-9;
			const { x, y } = range(); const amp = s.thickness ?? Math.min(x[1]! - x[0]!, y[1]! - y[0]!) * 0.03; const coils = Math.min(60, Math.max(2, s.coils ?? 10));
			const pts: Vec[] = [p]; for (let i = 0; i <= coils * 2; i++) { const f = 0.1 + 0.8 * i / (coils * 2); const side = i === 0 || i === coils * 2 ? 0 : i % 2 ? 1 : -1; pts.push([p[0]! + dx * f - dy / len * amp * side, p[1]! + dy * f + dx / len * amp * side]); }
			pts.push(q); path("spring", pts, s, false, false); label(s, along(p, q, 0.5, 0.8, 0.2), 14);
		},
		curve(f: unknown, o?: unknown): void {
			if (f && typeof f === "object" && typeof (f as any).y === "function") {
				const { x: X, y: Y } = f as { x?: unknown; y: (t: number) => number }; if (typeof X !== "function") return pen.curve(Y, o);
				const s = styleOf(o) as Style & { from?: number; to?: number }; const from = s.from ?? 0, to = s.to ?? 2 * Math.PI; path("curve", Array.from({ length: 241 }, (_, i) => { const t = from + (to - from) * i / 240; return [X(t), Y(t)]; }), { ...s, fill: false }, false, false); return;
			}
			if (typeof f !== "function") throw new Error(`curve(): the first argument must be a function like x => Math.sin(x), got ${show(f)}`);
			const s = styleOf(o) as Style & { from?: number; to?: number; under?: boolean }; const { x, y } = range(); const from = s.from ?? x[0]!, to = s.to ?? x[1]!; const n = 240;
			let run: Vec[] = []; const flush = () => { if (run.length > 1) { if (s.under) path("curve", [[run[0]![0]!, 0], ...run, [run.at(-1)![0]!, 0]], { color: s.color, opacity: 0.18 * (s.opacity ?? 1) }, true, true); path("curve", run, { ...s, fill: false }, false, false); for (const q of [shapes[shapes.length - 1], s.under ? shapes[shapes.length - 2] : undefined]) if (q?.kind === "path") q.free = true; } run = []; };
			const limit = (y[1]! - y[0]!) * 20; const inView: Vec[] = []; let last: Vec | undefined; let defined = 0;
			for (let i = 0; i <= n; i++) { const X = from + (to - from) * i / n; let Y: unknown; try { Y = f(X); } catch (e) { throw f.length > 1 ? new Error("curve(): the function gets only x. Use c from draw(c) directly: c.curve((x) => ...)") : e; } if (Y && typeof Y === "object") throw new Error("curve(): the function must return one number y for each x. For a path of points use c.path(points)."); if (isNum(Y) && Number.isFinite(Y)) { defined++; if (Math.abs(Y) < Math.abs(y[1]!) + Math.abs(y[0]!) + limit) { run.push([X, Y]); last = [X, Y]; if (Y >= y[0]! && Y <= y[1]! && X >= x[0]! && X <= x[1]!) inView.push(last); } else flush(); } else flush(); }
			flush(); if (!defined) throw new Error("curve(): the function returned no finite number anywhere between " + from + " and " + to);
			if (last) label(s, inView.length ? [0.94, 0.8, 0.62, 0.4, 0.2, 0.06].map((k) => inView[Math.floor(k * inView.length)]!) : [last]);
		},
		angle(center: unknown, radius: unknown, from: unknown, to: unknown, o?: unknown) {
			const s = styleOf(o); const c = vec("angle", "center", center) as [number, number]; const r = num("angle", "radius", radius), a = num("angle", "from", from), b = num("angle", "to", to);
			path("angle", Array.from({ length: 33 }, (_, i) => { const t = a + (b - a) * i / 32; return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]; }), s, false, false);
			label(s, [[c[0] + r * Math.cos((a + b) / 2), c[1] + r * Math.sin((a + b) / 2)]], 5);
		},
		trail(name: unknown, point: unknown, o?: unknown) {
			if (typeof name !== "string") { o = point; point = name; name = "trail"; }
			const s = styleOf(o) as Style & { seconds?: number }; const at = vec("trail", "point", point); const key = String(name); const t = now(); let list = trails.get(key); if (!list) trails.set(key, list = []);
			if (!list.length || t > list.at(-1)!.t + 1 / 61) list.push({ t, p: at }); if (list.length > 4000) list.splice(0, 1000);
			const pts = list.filter((e) => e.t <= t + 1e-9 && (s.seconds === undefined || e.t >= t - s.seconds)).map((e) => e.p); if (pts.length > 1) path("trail", pts, { width: 2, opacity: 0.6, ...s }, false, false);
		},
		box(center: unknown, size: unknown, o?: unknown) {
			const s = styleOf(o); const c = vec("box", "center", center), d = Array.isArray(size) ? vec("box", "size", size) : [0, 0, 0].map(() => num("box", "size", size)); const z = c[2] ?? 0;
			const at = (i: number, j: number, k: number): Vec => [c[0]! + i * d[0]! / 2, c[1]! + j * d[1]! / 2, z + k * (d[2] ?? 0) / 2];
			const faces: [Vec[], number][] = [[[at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)], 1], [[at(-1, -1, -1), at(1, -1, -1), at(1, 1, -1), at(-1, 1, -1)], 0.5], [[at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), at(1, -1, 1)], 0.8], [[at(-1, -1, -1), at(-1, 1, -1), at(-1, 1, 1), at(-1, -1, 1)], 0.65], [[at(-1, 1, -1), at(1, 1, -1), at(1, 1, 1), at(-1, 1, 1)], 0.7], [[at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1)], 0.75]];
			for (const [pts, shade] of faces) push({ kind: "path", pts, closed: true, arrow: false, ...paint({ ...s, width: s.width ?? 1 }, true), shade }); label(s, [[c[0]!, c[1]!, z + (d[2] ?? 0) / 2], c]);
		},
		surface(f: unknown, o?: unknown) {
			if (typeof f !== "function") throw new Error(`surface(): the first argument must be a function like (x, y) => x * y, got ${show(f)}`);
			const s = styleOf(o) as Style & { x?: Vec; y?: Vec; n?: number }; const r = range(); const X = s.x ?? r.x, Y = s.y ?? r.y; const n = Math.min(40, Math.max(6, Math.round(s.n ?? 24))); const grid: Vec[][] = []; let lo = Infinity, hi = -Infinity;
			for (let i = 0; i <= n; i++) { grid.push([]); for (let j = 0; j <= n; j++) { const x = X[0]! + (X[1]! - X[0]!) * i / n, y = Y[0]! + (Y[1]! - Y[0]!) * j / n; const z = f(x, y); if (!isNum(z) || !Number.isFinite(z)) throw new Error(`surface(): the function returned ${show(z)} at x=${x.toFixed(2)}, y=${y.toFixed(2)}`); lo = Math.min(lo, z); hi = Math.max(hi, z); grid[i]!.push([x, y, z]); } }
			for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const q = [grid[i]![j]!, grid[i + 1]![j]!, grid[i + 1]![j + 1]!, grid[i]![j + 1]!]; const z = (q[0]![2]! + q[2]![2]!) / 2; push({ kind: "path", pts: q, closed: true, arrow: false, ...paint({ ...s, opacity: s.opacity ?? 0.92, width: 0.5 }, true), shade: 0.45 + 0.55 * (hi > lo ? (z - lo) / (hi - lo) : 1) }); }
		},
	};
	return { ...pen, sphere: pen.ball, point: pen.dot, vector: pen.arrow, plot: pen.curve, label: pen.text };
}
export type Pen = ReturnType<typeof createPen>;
