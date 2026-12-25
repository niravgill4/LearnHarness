import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AsciiLandscape, AsciiThumb, LandscapeControls, LandscapeProvider } from "../components/ascii-landscape.tsx";
import { RecentSessions } from "../components/recent-sessions.tsx";
import { ServerEventsProvider, type NotifySource } from "../components/server-events.tsx";

const g = globalThis as Record<string, unknown>;
const GLOBALS = ["window", "self", "document", "HTMLElement", "ResizeObserver", "MutationObserver", "IntersectionObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "fetch", "IS_REACT_ACT_ENVIRONMENT"];
const saved = new Map<string, PropertyDescriptor | undefined>();
const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

let root: Root | null = null;
let reducedMotion = false;
let showing: ((visible: boolean) => void)[] = [];
const played = new WeakMap<object, string[]>();
const calls = (video: Element) => played.get(video) ?? [];

beforeEach(() => {
	for (const name of GLOBALS) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
	const { window, document } = parseHTML("<!doctype html><html><body><main></main></body></html>");
	Object.assign(window, { matchMedia: () => ({ matches: reducedMotion, addEventListener() {}, removeEventListener() {} }) });
	reducedMotion = false; showing = [];
	// linkedom has no media support, so record what the clip is asked to do.
	for (const [name, result] of [["play", () => Promise.resolve()], ["pause", () => {}], ["load", () => {}]] as const) {
		(window.HTMLElement.prototype as unknown as Record<string, unknown>)[name] = function (this: object) { played.set(this, [...(played.get(this) ?? []), name]); return result(); };
	}
	class Observer { observe() {} disconnect() {} }
	class Visibility extends Observer { constructor(tell: (entries: { isIntersecting: boolean }[]) => void) { super(); showing.push((isIntersecting) => tell([{ isIntersecting }])); } }
	const fakes: Record<string, unknown> = {
		window, self: window, document, HTMLElement: window.HTMLElement, 
		ResizeObserver: Observer, MutationObserver: Observer, IntersectionObserver: Visibility, IS_REACT_ACT_ENVIRONMENT: true,
		getComputedStyle: () => ({ getPropertyValue: () => "#ffffff" }), requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
	};
	for (const [name, value] of Object.entries(fakes)) set(name, value);
});
afterEach(async () => {
	if (root) await act(async () => root!.unmount());
	root = null;
	for (const [name, descriptor] of saved) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete g[name];
});

const mount = async (node: React.ReactNode) => {
	root = createRoot(document.querySelector("main")!);
	await act(async () => root!.render(node));
};
const video = () => document.querySelector("video")!;

describe("the ASCII videos", () => {
	it("plays the supplied video once its window is on screen, and pauses it offscreen", async () => {
		await mount(<AsciiLandscape scene={0} />);
		assert.ok(!video(), "nothing downloads before the window is seen");
		await act(async () => showing[0]!(true));
		assert.equal(video().getAttribute("src"), "/landscapes/rainforest-falls-mist.mp4");
		assert.equal(calls(video()).at(-1), "play");
		await act(async () => showing[0]!(false));
		assert.equal(calls(video()).at(-1), "pause");
	});

	it("drops the download of a scene that is replaced", async () => {
		await mount(<AsciiLandscape scene={0} />);
		await act(async () => showing[0]!(true));
		const first = video();
		await act(async () => root!.render(<AsciiLandscape scene={1} />));
		assert.ok(!first.getAttribute("src"));
		assert.equal(video().getAttribute("src"), "/landscapes/lighthouse-storm.mp4");
	});

	it("keeps the still and loads no video with reduced motion", async () => {
		reducedMotion = true;
		await mount(<AsciiLandscape scene={0} />);
		await act(async () => showing[0]!(true));
		assert.ok(!video());
		assert.match(document.querySelector(".ascii-landscape")!.getAttribute("style") ?? "", /rainforest-falls-mist\.webp/);
	});

	it("still plays in a browser without IntersectionObserver", async () => {
		set("IntersectionObserver", undefined);
		await mount(<AsciiLandscape scene={0} />);
		assert.equal(calls(video()).at(-1), "play");
	});

	it("the pause button stops the video", async () => {
		await mount(<LandscapeProvider><AsciiLandscape /><LandscapeControls compact /></LandscapeProvider>);
		await act(async () => showing[0]!(true));
		assert.equal(calls(video()).at(-1), "play");
		await act(async () => document.querySelector('[aria-label="Pause landscape animation"]')!.dispatchEvent(new window.Event("click", { bubbles: true })));
		assert.equal(calls(video()).at(-1), "pause");
	});

	it("a thumbnail plays only while its row is hovered", async () => {
		await mount(<a href="/x"><AsciiThumb scene={2} /></a>);
		assert.ok(!video());
		const row = document.querySelector("a")!;
		await act(async () => row.dispatchEvent(new window.Event("pointerenter")));
		assert.equal(video().getAttribute("src"), "/landscapes/small/cherry-blossom-river.mp4");
		await act(async () => row.dispatchEvent(new window.Event("pointerleave")));
		assert.ok(!video());
	});
});

describe("recent sessions", () => {
	const chat = (title: string) => ({ id: `chat_${title}`, title, kind: "teach", phase: "teach", updatedAt: Date.now() });
	const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });
	let replies: ((value: unknown) => void)[] = [];
	let reopen = () => {};
	const open = async () => {
		replies = [];
		set("fetch", () => new Promise((resolve) => replies.push(resolve)));
		const source: NotifySource = { close() {}, onOpen: (cb) => { reopen = cb; }, onEvent() {} };
		await mount(<ServerEventsProvider connect={() => source}><RecentSessions /></ServerEventsProvider>);
	};
	const titles = () => [...document.querySelectorAll("strong")].map((node) => node.textContent);

	it("a slow older answer never replaces a newer list", async () => {
		await open();
		await act(async () => reopen());
		await act(async () => replies.at(-1)!(answer({ chats: [chat("new")] })));
		await act(async () => replies[0]!(answer({ chats: [chat("old")] })));
		assert.deepEqual(titles(), ["new"]);
	});

	it("an older answer still counts when the newer request failed", async () => {
		await open();
		await act(async () => reopen());
		await act(async () => replies.at(-1)!(answer({ error: "unavailable" }, false)));
		await act(async () => replies.at(-2)!(answer({ chats: [chat("older")] })));
		assert.deepEqual(titles(), ["older"]);
	});

	it("a failed refresh keeps the list on screen", async () => {
		await open();
		await act(async () => replies.at(-1)!(answer({ chats: [chat("kept")] })));
		await act(async () => reopen());
		await act(async () => replies.at(-1)!(answer({ error: "unavailable" }, false)));
		assert.deepEqual(titles(), ["kept"]);
	});
});
