/** The minimal home's KnowledgeSummary: a heading and three labelled
 * counts (propositions, sessions, imported notes). Pure body: props in,
 * markup out. No dot separators, and imported notes stay a COUNT, never
 * the file list. */
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { describe, it } from "node:test";
import { KnowledgeSummary } from "../components/minimal-home.tsx";

function render(props: Partial<Parameters<typeof KnowledgeSummary>[0]> = {}) {
	return renderToStaticMarkup(
		React.createElement(KnowledgeSummary, {
			propositions: 12,
			chains: 5,
			teachSessions: 3,
			practiceSessions: 2,
			importedNotes: 4,
			...props,
		}),
	);
}

/** Each labelled group: [label, the large number, the small line below it]. */
function groups(html: string) {
	return [...html.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd>(?:<p[^>]*>([^<]*)<\/p>)?/g)].map(([, label, value, detail]) => [label, value, detail]);
}

describe("KnowledgeSummary", () => {
	it("every count has its own label, in reading order, with no dot separators", () => {
		const html = render();
		assert.deepEqual(groups(html), [
			["Propositions", "12", "5 chains"],
			["Sessions", "5", "2 practice"],
			["Imported notes", "4", undefined],
		]);
		assert.ok(!html.includes(" · "), "no dot separators anywhere");
	});

	it("singularizes: one chain, not '1 chains'", () => {
		const html = render({ propositions: 1, chains: 1, teachSessions: 1, practiceSessions: 1, importedNotes: 1 });
		assert.deepEqual(groups(html), [
			["Propositions", "1", "1 chain"],
			["Sessions", "2", "1 practice"],
			["Imported notes", "1", undefined],
		]);
	});

	it("imported notes are a COUNT — never the file list (owner: 'the number of imported notes')", () => {
		const html = render({ importedNotes: 7 });
		assert.deepEqual(groups(html)[2], ["Imported notes", "7", undefined]);
		assert.ok(!html.includes(".md"), "no file paths render");
		assert.ok(!html.includes("truncate"), "no truncating source rows");
	});

	it("the empty knowledge base points to sessions and the learner's own material, without dropping statistics", () => {
		const html = render({ propositions: 0, chains: 0, teachSessions: 0, practiceSessions: 0, importedNotes: 0 });
		assert.ok(html.includes("Start a session below, or bring your own material.</p>"));
		assert.deepEqual(groups(html).map(([, value]) => value), ["0", "0", "0"]);
	});

	it("non-empty shows no empty-state hint", () => {
		assert.ok(!render().includes("Start a session below"));
	});
});
