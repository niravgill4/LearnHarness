// Documents are read outside the server process, and attached images are size
// checked before they are decoded.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { runCapped } from "../lib/isolated-parse.ts";
import { createPluginDocumentConverter } from "../src/server/plugin-documents.ts";
import { createPdfReadTools } from "../src/agent/tools/pdf-read.ts";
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

/** Resolves with the result, and whether a child process ran on the way. */
async function watchForChild<T>(work: Promise<T>): Promise<{ result: T; ranChild: boolean }> {
	let settled = false;
	let ranChild = false;
	const done = work.finally(() => { settled = true; });
	while (!settled) {
		if (process.getActiveResourcesInfo().includes("ProcessWrap")) ranChild = true;
		await new Promise(resolve => setImmediate(resolve));
	}
	return { result: await done, ranChild };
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
	await assert.rejects(runCapped(["-e", allocate(150)], new Uint8Array(), { deadlineMs: 20_000, memoryMB: 300 }));
});

test("a child within the memory cap finishes", async () => {
	assert.equal(await runCapped(["-e", allocate(1)], new Uint8Array(), { deadlineMs: 20_000, memoryMB: 300 }), "survived");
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

test("an attached phone photo sized image is still accepted", async () => {
	const images = await submit(png(6000, 4000));
	assert.equal(images?.length, 1);
});
