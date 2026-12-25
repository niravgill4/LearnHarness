/** Where the simulation engine puts words and how far the camera stands back. Pure, so it needs no canvas. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crowding, flatCamera, heightFor, keepsIn, placeWords, roughWidth, standBack } from "../src/sim-kit/layout.ts";
import { Sim } from "../src/sim-kit/model.ts";

const picture = (draw: (c: any) => void, W = 600, view: any = { x: [0, 10], y: [0, 10] }) => {
	const sim = new Sim({ view, draw }); const shapes = sim.frame(), b = sim.bounds(); const cam = flatCamera(view, b, W, heightFor(view, false, b, W));
	return { shapes, cam, placed: placeWords(shapes, cam, roughWidth) };
};
const apart = (placed: ReturnType<typeof placeWords>) => assert.deepEqual(crowding(placed), []);

describe("simulation layout", () => {
	it("keeps names apart when the things they name are close together, on a computer and on a phone", () => {
		for (const W of [600, 350]) apart(picture((c) => { for (let i = 0; i < 5; i++) c.dot([5 + i * 0.3, 5], { label: `particle ${"abcde"[i]}` }); }, W).placed);
	});
	it("leaves a word where the author put it when nothing is in the way", () => {
		const { placed, cam } = picture((c) => c.text([5, 8], "air")); const [x, y] = cam.map([5, 8]);
		assert.ok(Math.abs(placed[0]!.x - x) < 1 && Math.abs(placed[0]!.y - y) < 1);
	});
	it("moves a word off a line that runs through it, and keeps it inside the picture", () => {
		const { placed } = picture((c) => { c.line([0, 5], [10, 5]); c.text([5, 5], "surface"); c.text([0, 9.9], "at the very edge"); });
		assert.ok(placed[0]!.crossed < 0.2, `crossed ${placed[0]!.crossed}`);
		for (const p of placed) assert.ok(p.box[0] >= 0 && p.box[1] >= 0 && p.box[2] <= 600);
		apart(placed);
	});
	it("puts sentences under the picture and names in it", () => {
		const { shapes, placed } = picture((c) => { c.text([5, 5], "Some light escapes, bending away from the normal"); c.note("Short."); c.text([2, 2], "water"); });
		assert.deepEqual(placed.map((p) => p.q.text), ["water"]);
		assert.deepEqual(shapes.filter((q) => q.kind === "text" && q.note).length, 2);
	});
	it("does not let labels jump about while things move", () => {
		const memory = new Map(); let last: { x: number; y: number } | undefined;
		for (let i = 0; i < 120; i++) {
			const view = { x: [0, 10], y: [0, 10] }; const sim = new Sim({ view, draw: (c: any) => { c.dot([2 + i * 0.05, 5], { label: "ball" }); c.line([5, 0], [5, 10]); } }); const cam = flatCamera(view, sim.bounds(), 600, 460);
			const [p] = placeWords(sim.frame(), cam, roughWidth, memory); if (last) assert.ok(Math.hypot(p!.x - last.x, p!.y - last.y) < 14, `frame ${i} jumped`); last = { x: p!.x, y: p!.y };
		}
	});
	it("steps back for things that leave the picture, but not for waves, and never too far", () => {
		const b = { x: [0, 10], y: [0, 10] }; const seen = (draw: (c: any) => void) => standBack(b, keepsIn(new Sim({ view: b, draw }).frame(), b) ?? b);
		assert.deepEqual(seen((c) => c.circle([5, 5], 40)), b);
		assert.ok(seen((c) => c.ball([14, 5], 1)).x[1]! > 15);
		const far = seen((c) => c.ball([900, 5], 1)); assert.ok(far.x[1]! - far.x[0]! <= 25.001);
	});
	it("draws a large disc as an edge with a light tint, so that what lies on it stays visible", () => {
		const { shapes } = picture((c) => c.circle([5, 5], 4, { color: "teal" }));
		assert.deepEqual(shapes.map((q) => q.kind === "disc" && [q.fill, q.stroke, q.opacity]), [["teal", undefined, 0.12], [undefined, "teal", 1]]);
	});
});
