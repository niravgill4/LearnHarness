import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { AsciiLandscape } from "../components/ascii-landscape.tsx";
import { RecentSessions } from "../components/recent-sessions.tsx";
import { ServerEventsProvider, type NotifySource } from "../components/server-events.tsx";
import { AsciiLandscapeRenderer, type AsciiScene } from "../lib/ascii-landscape-renderer.ts";

const g = globalThis as Record<string, unknown>;
const GLOBALS = ["window", "self", "document", "HTMLElement", "HTMLVideoElement", "HTMLImageElement", "Image", "ResizeObserver", "MutationObserver", "IntersectionObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "fetch", "IS_REACT_ACT_ENVIRONMENT"];
const saved = new Map<string, PropertyDescriptor | undefined>();
const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

class Media extends EventTarget {
	src = "";
	calls: string[] = [];
	pause() { this.calls.push("pause"); }
	play() { this.calls.push("play"); return Promise.resolve(); }
	load() { this.calls.push("load"); }
	removeAttribute(name: string) { if (name === "src") this.src = ""; }
}
class FakeVideo extends Media {}
class FakeImage extends Media {}

let videos: FakeVideo[] = [];
let sheetInk: object | null = {};
let root: Root | null = null;
let uploads = 0;
let frame: ((now: number) => void) | null = null;

const pen = () => new Proxy({}, { get: () => () => {}, set: () => true });
/** A WebGL context that accepts everything and counts texture uploads. */
const gl = () => new Proxy({}, { get: (_, name) => (name === "texImage2D" ? () => { uploads++; } : name === "getExtension" ? () => ({ loseContext() {} }) : /^[A-Z_0-9]+$/.test(String(name)) ? 1 : () => ({})) });

beforeEach(() => {
	for (const name of GLOBALS) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
	const { window, document } = parseHTML("<!doctype html><html><body><main></main></body></html>");
	Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
	videos = []; uploads = 0; sheetInk = pen();
	const create = document.createElement.bind(document);
	document.createElement = ((tag: string) => {
		if (tag === "video") { const video = new FakeVideo(); videos.push(video); return video; }
		const element = create(tag);
		if (tag === "canvas") Object.assign(element, { getContext: (kind: string) => (kind === "2d" ? sheetInk : gl()) });
		return element;
	}) as typeof document.createElement;
	class Observer { observe() {} disconnect() {} }
	const fakes: Record<string, unknown> = {
		window, self: window, document, HTMLElement: window.HTMLElement, HTMLVideoElement: FakeVideo, HTMLImageElement: FakeImage, Image: FakeImage,
		ResizeObserver: Observer, MutationObserver: Observer, IntersectionObserver: undefined, IS_REACT_ACT_ENVIRONMENT: true,
		getComputedStyle: () => ({ getPropertyValue: () => "#ffffff" }), requestAnimationFrame: (next: (now: number) => void) => { frame = next; return 1; }, cancelAnimationFrame: () => {},
	};
	for (const [name, value] of Object.entries(fakes)) set(name, value);
});
afterEach(async () => {
	if (root) await act(async () => root!.unmount());
	root = null;
	for (const [name, descriptor] of saved) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete g[name];
});

const scene = (id: string): AsciiScene => ({ id, clip: `/${id}.mp4`, still: `/${id}.webp`, inset: 0, tint: "#336699" });
const renderer = () => {
	const canvas = document.createElement("canvas") as HTMLCanvasElement;
	return { canvas, art: AsciiLandscapeRenderer.create(canvas, { cell: 13, edge: () => [0, 0, 0, 0], focus: 0.5 }, () => {})! };
};

describe("the ASCII landscape renderer", () => {
	it("stops a scene that is replaced before it loads, and the one on screen once the next is up", () => {
		const { art } = renderer();
		art.show(scene("a"), true, true);
		videos[0]!.dispatchEvent(new Event("loadeddata"));
		art.show(scene("b"), true, true);
		art.show(scene("c"), true, true);
		assert.equal(videos[1]!.src, "", "the skipped clip stops downloading");
		assert.equal(videos[0]!.src, "/a.mp4", "the clip on screen stays until the next one loads");
		videos[2]!.dispatchEvent(new Event("loadeddata"));
		assert.equal(videos[0]!.calls.at(-1), "pause");
		assert.equal(videos[0]!.src, "/a.mp4", "the leaving clip is still drawn while it wipes away");
		for (let now = 100; now < 3000; now += 60) frame!(now);
		assert.equal(videos[0]!.src, "", "and is dropped after the wipe");
		assert.equal(videos[2]!.src, "/c.mp4");
		art.dispose();
	});

	it("drops the old clip at once when scenes change without a wipe", () => {
		const { art } = renderer();
		art.show(scene("a"), true, false);
		videos[0]!.dispatchEvent(new Event("loadeddata"));
		art.show(scene("b"), true, false);
		videos[1]!.dispatchEvent(new Event("loadeddata"));
		assert.equal(videos[0]!.src, "");
		art.dispose();
	});

	it("draws the character sheet on a later fit when the first try had no canvas to draw on", () => {
		sheetInk = null;
		const { art } = renderer();
		assert.equal(uploads, 0);
		sheetInk = pen();
		(art as unknown as { fit(): void }).fit();
		assert.equal(uploads, 1);
		art.dispose();
	});
});

it("a landscape still loads its scene in a browser without IntersectionObserver", async () => {
	root = createRoot(document.querySelector("main")!);
	await act(async () => root!.render(<AsciiLandscape scene={0} />));
	assert.equal(videos.length, 1);
});

describe("recent sessions", () => {
	const chat = (title: string) => ({ id: `chat_${title}`, title, kind: "teach", phase: "teach", updatedAt: Date.now() });
	const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });
	let replies: ((value: unknown) => void)[] = [];
	let reopen = () => {};
	const mount = async () => {
		replies = [];
		set("fetch", () => new Promise((resolve) => replies.push(resolve)));
		const source: NotifySource = { close() {}, onOpen: (cb) => { reopen = cb; }, onEvent() {} };
		root = createRoot(document.querySelector("main")!);
		await act(async () => root!.render(<ServerEventsProvider connect={() => source}><RecentSessions /></ServerEventsProvider>));
	};
	const titles = () => [...document.querySelectorAll("strong")].map((node) => node.textContent);

	it("a slow older answer never replaces a newer list", async () => {
		await mount();
		await act(async () => reopen());
		await act(async () => replies.at(-1)!(answer({ chats: [chat("new")] })));
		await act(async () => replies[0]!(answer({ chats: [chat("old")] })));
		assert.deepEqual(titles(), ["new"]);
	});

	it("an older answer still counts when the newer request failed", async () => {
		await mount();
		await act(async () => reopen());
		await act(async () => replies.at(-1)!(answer({ error: "unavailable" }, false)));
		await act(async () => replies.at(-2)!(answer({ chats: [chat("older")] })));
		assert.deepEqual(titles(), ["older"]);
	});

	it("a failed refresh keeps the list on screen", async () => {
		await mount();
		await act(async () => replies.at(-1)!(answer({ chats: [chat("kept")] })));
		await act(async () => reopen());
		await act(async () => replies.at(-1)!(answer({ error: "unavailable" }, false)));
		assert.deepEqual(titles(), ["kept"]);
	});
});
