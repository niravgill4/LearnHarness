// Large pictures a learner attaches, and many downloads asked for at once.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { validatePluginSubmissionImageArray } from "../src/core/plugin-submissions.ts";
import { processAttachmentFiles, type AttachedImage, type StudyAttachment } from "../lib/file-attachments";
import { createPdfReadTools } from "../src/agent/tools/pdf-read.ts";
import { safeFetchOverride } from "../src/agent/tools/safe-fetch.ts";
import { createWebTools } from "../src/agent/tools/web.ts";

const picture = (data: string) => [{ type: "image" as const, mimeType: "image/png", data }];

test("a large picture is accepted, and a malformed one is still refused", () => {
	const data = Buffer.alloc(12 * 1024 * 1024, 7).toString("base64");
	assert.equal(validatePluginSubmissionImageArray(picture(data))[0]!.data.length, data.length);
	for (const bad of ["AAA", "AA=A", "A===", "AAAA====", "AA A", "AAAAA", "AB=="])
		assert.throws(() => validatePluginSubmissionImageArray(picture(bad)), bad);
});

/** Stands in for the browser's reader and canvas. */
function browser(t: TestContext, width: number, height: number) {
	const drawn: { width: number; height: number }[] = [];
	const globals = globalThis as unknown as Record<string, unknown>;
	const before = { FileReader: globals.FileReader, createImageBitmap: globals.createImageBitmap, document: globals.document };
	t.after(() => Object.assign(globals, before));
	globals.FileReader = class {
		result = ""; onload?: () => void;
		readAsDataURL(blob: Blob) {
			void blob.arrayBuffer().then(bytes => { this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString("base64")}`; this.onload?.(); });
		}
	};
	globals.createImageBitmap = async () => ({ width, height, close() {} });
	globals.document = { createElement: () => ({
		width: 0, height: 0,
		getContext: () => ({ fillRect() {}, drawImage() {} }),
		toBlob(done: (blob: Blob) => void, type: string) {
			drawn.push({ width: this.width, height: this.height });
			done(new Blob(["smaller"], { type }));
		},
	}) };
	return drawn;
}

async function attach(file: File) {
	let attached: StudyAttachment[] = [];
	await processAttachmentFiles([file], null, list => { attached = list; });
	return attached[0] as AttachedImage;
}

test("a large photo is made smaller before it is sent", async (t) => {
	const drawn = browser(t, 4000, 3000);
	const sent = await attach(new File([new Uint8Array(3 * 1024 * 1024)], "photo.png", { type: "image/png" }));
	assert.deepEqual(drawn, [{ width: 2000, height: 1500 }]);
	assert.equal(sent.mimeType, "image/jpeg");
	assert.equal(Buffer.from(sent.data, "base64").toString(), "smaller");
	assert.equal(sent.name, "photo.png");
});

test("a small picture, a moving one and one the browser cannot redraw are sent as they are", async (t) => {
	const drawn = browser(t, 4000, 3000);
	const small = await attach(new File(["tiny"], "a.png", { type: "image/png" }));
	const moving = await attach(new File([new Uint8Array(2 * 1024 * 1024)], "a.gif", { type: "image/gif" }));
	(globalThis as unknown as Record<string, unknown>).createImageBitmap = async () => { throw new Error("cannot decode"); };
	const broken = await attach(new File([new Uint8Array(2 * 1024 * 1024)], "a.jpg", { type: "image/jpeg" }));
	assert.deepEqual(drawn, []);
	assert.equal(small.data, Buffer.from("tiny").toString("base64"));
	assert.equal(moving.mimeType, "image/gif");
	assert.equal(broken.mimeType, "image/jpeg");
	assert.equal(Buffer.from(broken.data, "base64").length, 2 * 1024 * 1024);
});

/** Downloads that stay open until the test lets one finish. */
function slowSite(t: TestContext, type: string) {
	const open: (() => void)[] = [];
	const asked: string[] = [];
	safeFetchOverride.current = url => new Promise(resolve => {
		asked.push(url);
		open.push(() => resolve(new Response("page text ".repeat(50), { headers: { "content-type": type } })));
	});
	t.after(() => { safeFetchOverride.current = undefined; });
	return { open, asked };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test("web pages and downloaded PDFs are fetched a few at a time", async (t) => {
	const site = slowSite(t, "text/plain");
	const dir = await mkdtemp(join(tmpdir(), "lh-downloads-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const page = createWebTools(() => null).web_fetch!;
	const paper = createPdfReadTools(dir).web_fetch_pdf!;
	const work = Array.from({ length: 12 }, (_, i) => i % 2
		? page.execute(`p${i}`, { url: `https://example.test/${i}` } as never)
		: paper.execute(`d${i}`, { url: `https://example.test/${i}.pdf` } as never));
	await settle();
	assert.equal(site.asked.length, 4);
	for (let finished = 0; finished < 12; finished++) {
		site.open.shift()!();
		await settle();
		assert.ok(site.open.length <= 4, `${site.open.length} open`);
	}
	await Promise.all(work);
	assert.equal(site.asked.length, 12);
});

test("a page still waiting when its caller gives up is never fetched", async (t) => {
	const site = slowSite(t, "text/plain");
	const page = createWebTools(() => null).web_fetch!;
	const get = (i: number, signal?: AbortSignal) => page.execute(`p${i}`, { url: `https://example.test/${i}` } as never, signal);
	const first = Array.from({ length: 4 }, (_, i) => get(i));
	await settle();
	const giveUp = new AbortController();
	const waiting = get(4, giveUp.signal);
	await settle();
	giveUp.abort();
	assert.match(JSON.stringify(await waiting), /Too many downloads at once/);
	while (site.open.length) site.open.shift()!();
	await Promise.all(first);
	const next = get(5);
	await settle();
	assert.deepEqual(site.asked.slice(4), ["https://example.test/5"]);
	site.open.shift()!();
	await next;
});
