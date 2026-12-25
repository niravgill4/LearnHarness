import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AsciiThumb, LANDSCAPES, landscapeIndexFor } from "../components/ascii-landscape.tsx";
import { PlanRail } from "../components/lesson-frame.tsx";
import { inkOn } from "../src/core/themes.ts";

describe("landscapes", () => {
	it("a session always gets the same scene, inside the range, and sessions spread across all of them", () => {
		const seen = new Set<number>();
		for (let i = 0; i < 400; i++) {
			const index = landscapeIndexFor(`chat_${i.toString(36)}_${(i * 7919).toString(16)}`);
			assert.ok(Number.isInteger(index) && index >= 0 && index < LANDSCAPES.length, String(index));
			seen.add(index);
		}
		assert.equal(seen.size, LANDSCAPES.length);
		assert.equal(landscapeIndexFor("chat_a"), landscapeIndexFor("chat_a"));
	});

	it("every scene ships its video and still, full size and small", () => {
		for (const { id } of LANDSCAPES) {
			for (const file of [`${id}.mp4`, `${id}.webp`, `small/${id}.mp4`, `small/${id}.webp`]) {
				assert.ok(existsSync(new URL(`../public/landscapes/${file}`, import.meta.url)), file);
			}
		}
	});

	it("a thumbnail is decorative and shows the still of its own scene", () => {
		const html = renderToStaticMarkup(<AsciiThumb scene={0} />);
		assert.match(html, /aria-hidden="true"/);
		assert.match(html, /--landscape-still:url\(\/landscapes\/small\/rainforest-falls-mist\.webp\)/);
		assert.doesNotMatch(html, /<video/);
	});
});

describe("plan rail", () => {
	it("renders nothing until the session has a plan", () => {
		assert.equal(renderToStaticMarkup(<PlanRail messages={[]} onOpen={() => {}} />), "");
	});
});

describe("inkOn", () => {
	it("keeps a theme's own ink when it reads, else picks the stronger of white and near-black", () => {
		assert.equal(inkOn("#14744a", ["#ffffff", "#13231a"]), "#ffffff");
		assert.equal(inkOn("#7fd3a3", ["#131a16", "#edf3ee"]), "#131a16");
		assert.equal(inkOn("#4f8a46", ["#f4f1ea", "#5b5b5b"]), "#0a0d0b");
	});
});
