/** The map's key and the idea card's practice list, rendered to markup. */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { PracticeKey, PracticeList } from "../components/practice-map.tsx";
import type { PracticeResult } from "../src/core/index.ts";

const html = (element: React.ReactElement) => parseHTML(`<div id="root">${renderToStaticMarkup(element)}</div>`).document.getElementById("root")!;
const year = new Date().getFullYear();
const result = (day: number, mark: PracticeResult["mark"], chatId = `chat ${day}`): PracticeResult =>
	({ targets: ["p"], mark, at: new Date(year, 2, day, 12).getTime(), chatId, chatTitle: `Session ${day}` });

test("the key explains every mark, and only the switch is left when marks are off", () => {
	const on = html(createElement(PracticeKey, { shown: true, onChange: () => {} }));
	for (const label of ["Practice rings", "Solved", "Needed hints", "Missed", "Not practiced"]) assert.ok(on.textContent!.includes(label), label);
	assert.equal(on.querySelectorAll("svg").length, 4);
	assert.ok(on.querySelector('input[type="checkbox"]')!.hasAttribute("checked"));
	const off = html(createElement(PracticeKey, { shown: false, onChange: () => {} }));
	assert.equal(off.textContent!.trim(), "Practice rings");
	assert.equal(off.querySelectorAll("svg").length, 0);
});

test("an idea lists its five latest results with dates, each opening its session", () => {
	const list = html(createElement(PracticeList, { results: [result(9, "missed"), result(8, "hints"), result(7, "solved"), result(6, "solved"), result(5, "solved"), result(4, "missed")] }));
	const links = [...list.querySelectorAll("a")];
	assert.deepEqual(links.map((a) => a.textContent), ["MissedMar 9", "Solved with hintsMar 8", "SolvedMar 7", "SolvedMar 6", "SolvedMar 5"]);
	assert.equal(links[0]!.getAttribute("href"), "/chat/chat%209");
	assert.equal(links[0]!.getAttribute("title"), "Session 9");
});

test("a result from another year says which", () => {
	const list = html(createElement(PracticeList, { results: [{ ...result(3, "solved"), at: new Date(year - 1, 2, 3, 12).getTime() }] }));
	assert.equal(list.querySelector("a")!.textContent, `SolvedMar 3, ${year - 1}`);
});

test("an idea nobody practiced shows no list", () => {
	assert.equal(renderToStaticMarkup(createElement(PracticeList, { results: undefined })), "");
});
