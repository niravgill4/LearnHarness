// Documents, photos, figures and web pages are read outside the server process,
// one at a time, each with its own memory cap.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { readPage, runAlone, runCapped, searchPdf } from "../lib/isolated-parse.ts";
import { getExifOrientation } from "../src/agent/image-processing/exif-orientation.mjs";
import { getHeadless } from "../src/agent/subagents/headless.ts";
import { createPluginDocumentConverter } from "../src/server/plugin-documents.ts";
import { createPdfReadTools } from "../src/agent/tools/pdf-read.ts";
import { readBody } from "../src/agent/tools/safe-fetch.ts";
import { prepareSubmissionImages } from "../src/server/submission-images.ts";

/** A one-page PDF with one line of text. */
function pdf(text: string): Uint8Array<ArrayBuffer> {
	const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let body = "%PDF-1.4\n";
	const offsets = objects.map((object, i) => {
		const at = body.length;
		body += `${i + 1} 0 obj\n${object}\nendobj\n`;
		return at;
	});
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	body += offsets.map(at => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return new Uint8Array(Buffer.from(body, "latin1"));
}

const children: ChildProcess[] = [];
subscribe("child_process", message => { children.push((message as { process: ChildProcess }).process); });
test.beforeEach(() => { children.length = 0; });

/** Resolves with the result, and whether the document worker ran on the way. */
async function watchForChild<T>(work: Promise<T>): Promise<{ result: T; ranChild: boolean }> {
	const result = await work;
	const ranChild = children.some(child => child.spawnargs?.some(arg => arg.endsWith("document-worker.mjs")));
	children.length = 0;
	return { result, ranChild };
}

function upload(bytes: Uint8Array<ArrayBuffer>, name: string) {
	const form = new FormData();
	form.append("file", new File([bytes], name));
	return new Request("http://localhost/convert", { method: "POST", body: form });
}

test("the upload converter reads a PDF in a child process", async () => {
	const { result, ranChild } = await watchForChild(
		createPluginDocumentConverter().convert(upload(pdf("Isolated page"), "a.pdf"), new AbortController().signal));
	assert.match(result.markdown, /Isolated page/);
	assert.ok(ranChild, "parsed inside the server process");
});

test("the research PDF tools read a downloaded PDF in a child process", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "lh-isolation-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "paper.pdf");
	await writeFile(path, pdf("Downloaded page"));
	const tools = createPdfReadTools(dir);
	for (const [name, input] of [
		["pdf_info", { path }],
		["pdf_extract", { path, pages: "all" }],
		["pdf_search", { path, query: "Downloaded" }],
	] as const) {
		const { result, ranChild } = await watchForChild(tools[name]!.execute(name, input as never));
		assert.ok(ranChild, `${name} parsed inside the server process`);
		assert.doesNotMatch(JSON.stringify(result), /failed/, name);
		if (name !== "pdf_info") assert.match(JSON.stringify(result), /Downloaded page/, name);
	}
});

const allocate = (megabytes: number) =>
	`const kept = []; const timer = setInterval(() => { kept.push(Buffer.alloc(${megabytes} * 1048576, 1));` +
	` if (kept.length === 4) { clearInterval(timer); process.stdout.write("survived"); } }, 100);`;

test("a child is stopped once its real memory passes the cap", { skip: process.platform !== "linux" }, async () => {
	await assert.rejects(runCapped(["-e", allocate(150)], new Uint8Array(), { deadlineMs: 20_000, memoryMB: 300 }), { overMemory: true });
});

test("a child within the memory cap finishes", async () => {
	assert.equal(await runCapped(["-e", allocate(1)], new Uint8Array(), { deadlineMs: 20_000, memoryMB: 300 }), "survived");
});

test("a child that stops working is stopped early, a busy one is not", { skip: process.platform !== "linux" }, async () => {
	const options = { deadlineMs: 20_000, memoryMB: 300, stallMs: 1000 };
	const started = Date.now();
	await assert.rejects(runCapped(["-e", "setTimeout(() => {}, 15_000)"], new Uint8Array(), options), { stalled: true });
	assert.ok(Date.now() - started < 10_000);
	const busy = "const end = Date.now() + 2500; while (Date.now() < end); process.stdout.write('done')";
	assert.equal(await runCapped(["-e", busy], new Uint8Array(), options), "done");
});

/** A valid all-black 1-bit PNG: tiny on the wire, width × height once decoded. */
function png(width: number, height: number): Buffer {
	const table = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		let crc = 0xffffffff;
		for (const byte of body) crc = table[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 1;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height))),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

const engine = { model: { provider: "test", id: "test", input: ["text", "image"] } } as never;
const submit = (bytes: Buffer) =>
	prepareSubmissionImages([{ type: "image", data: bytes.toString("base64"), mimeType: "image/png" }], engine);

test("an attached image too large to decode is refused before decoding", async () => {
	await assert.rejects(submit(png(9000, 9000)), /too large/i);
});

test("an attached phone photo sized image is prepared in a child process", async () => {
	const { result: images, ranChild } = await watchForChild(submit(png(6000, 4000)));
	assert.equal(images?.length, 1);
	assert.ok(ranChild, "decoded inside the server process");
});

test("a malformed chunk size cannot trap the photo orientation reader", () => {
	const webp = Buffer.alloc(40);
	webp.write("RIFF", 0);
	webp.write("WEBP", 8);
	webp.write("JUNK", 12);
	webp.writeUInt32LE(0xfffffff8, 16);
	assert.equal(getExifOrientation(webp), 1);
});

const limits = { deadlineMs: 20_000, memoryMB: 300 };
/** Prints when it started and ended. */
const timed = "const at = Date.now(); setTimeout(() => process.stdout.write(JSON.stringify([at, Date.now()])), 150);";

test("heavy work takes turns, in order", async () => {
	const spans = (await Promise.all([1, 2, 3].map(() => runAlone(["-e", timed], new Uint8Array(), limits))))
		.map(output => JSON.parse(output) as [number, number]);
	for (const [i, [start]] of spans.entries())
		if (i) assert.ok(start >= spans[i - 1]![1], "two ran at once");
});

test("a caller that gives up while waiting leaves the queue at once", async () => {
	const first = runAlone(["-e", timed], new Uint8Array(), limits);
	const gone = new AbortController();
	const second = runAlone(["-e", timed], new Uint8Array(), { ...limits, signal: gone.signal });
	const third = runAlone(["-e", timed], new Uint8Array(), limits);
	const order: string[] = [];
	void first.then(() => order.push("first"));
	gone.abort();
	await assert.rejects(second.finally(() => order.push("second")), { name: "AbortError" });
	await third;
	assert.deepEqual(order, ["second", "first"]);
});

test("a stored PDF is not downloaded until its turn comes", async () => {
	let loaded = false;
	const first = runAlone(["-e", timed], new Uint8Array(), limits).then(() => assert.equal(loaded, false));
	const search = searchPdf(async () => { loaded = true; return pdf("Late page"); }, "Late");
	await first;
	assert.match(JSON.stringify(await search), /Late page/);
});

const svg = (body: string, side: number) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}">${body}</svg>`;

test("a figure is drawn in a child process", async () => {
	const { result, ranChild } = await watchForChild(getHeadless().renderSvg(svg('<rect width="50" height="50" fill="red"/>', 100)));
	assert.equal(result.subarray(1, 4).toString(), "PNG");
	assert.ok(ranChild, "drawn inside the server process");
});

test("a figure that needs too much memory is refused", { skip: process.platform !== "linux" }, async () => {
	const layer = '<g opacity="0.9"><rect width="3000" height="3000" fill="red"/>';
	await assert.rejects(getHeadless().renderSvg(svg(layer.repeat(80) + "</g>".repeat(80), 3000)), /figure is too large/);
});

test("a web page is read in a child process", async () => {
	const words = "Photosynthesis turns light into chemical energy, and plants store it as sugar. ".repeat(8);
	const html = `<html><head><title>Leaves</title></head><body><article><h1>Leaves</h1><p>${words}</p><p>${words}</p></article></body></html>`;
	const { result, ranChild } = await watchForChild(readPage(html));
	assert.equal(result?.title, "Leaves");
	assert.match(result!.content, /Photosynthesis/);
	assert.ok(ranChild, "read inside the server process");
});

test("a web page that needs too much memory is refused, and the server keeps answering", async () => {
	let ticks = 0;
	const timer = setInterval(() => ticks++, 20);
	try { await assert.rejects(readPage("<li>".repeat(1_300_000)), /page is too complex/); }
	finally { clearInterval(timer); }
	assert.ok(ticks > 10, "the server was blocked");
});

test("a download is stopped at its size limit, whatever its headers say", async () => {
	let sent = 0;
	const endless = new ReadableStream({ pull(controller) { sent++; controller.enqueue(new Uint8Array(1000)); } });
	await assert.rejects(readBody(new Response(endless), 10_000), /too large/i);
	assert.ok(sent < 20);
	assert.equal(new TextDecoder().decode(await readBody(new Response("short"), 10_000)), "short");
});
