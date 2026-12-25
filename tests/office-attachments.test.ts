import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { officeText, readOfficeAttachment } from "../lib/office-text";
import { collectDroppedAttachments, processAttachmentFiles, studyAttachmentPayload, type StudyAttachment } from "../lib/file-attachments";
import { POST } from "../app/api/documents/office/route";

function archive(entries: Record<string, string | Buffer>) {
	const files: Buffer[] = [];
	const directory: Buffer[] = [];
	let offset = 0;
	for (const [path, text] of Object.entries(entries)) {
		const name = Buffer.from(path);
		const bytes = Buffer.from(text);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50);
		local.writeUInt16LE(20, 4);
		local.writeUInt32LE(crc32(bytes), 14);
		local.writeUInt32LE(bytes.length, 18);
		local.writeUInt32LE(bytes.length, 22);
		local.writeUInt16LE(name.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50);
		central.writeUInt16LE(20, 4);
		local.copy(central, 6, 4, 28);
		central.writeUInt32LE(offset, 42);
		files.push(local, name, bytes);
		directory.push(central, name);
		offset += local.length + name.length + bytes.length;
	}
	const index = Buffer.concat(directory);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50);
	end.writeUInt16LE(directory.length / 2, 8);
	end.writeUInt16LE(directory.length / 2, 10);
	end.writeUInt32LE(index.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...files, index, end]);
}

const slide = (text: string) => `<slide><p><r><t>${text}</t></r></p></slide>`;

test("PowerPoint opens through the shared browser attachment path with slide order and speaker notes", async () => {
	const bytes = archive({
		"ppt/presentation.xml": '<presentation xmlns:r="urn:relationships"><sldId r:id="s2"/><sldId r:id="s1"/></presentation>',
		"ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="s1" Target="slides/slide1.xml"/><Relationship Id="s2" Target="slides/slide2.xml"/></Relationships>',
		"ppt/slides/slide1.xml": slide("Second &amp; final"),
		"ppt/slides/slide2.xml": slide("Opening example"),
		"ppt/slides/_rels/slide2.xml.rels": '<Relationships><Relationship Type="urn:rel/notesSlide" Target="../notesSlides/notesSlide7.xml"/></Relationships>',
		"ppt/notesSlides/notesSlide7.xml": slide("Ask why this happens."),
	});
	const file = new File([new Uint8Array(bytes)], "lecture.PPTX");
	const captured: StudyAttachment[] = [];
	const dropped = await collectDroppedAttachments({ items: [], files: [file] } as unknown as DataTransfer);
	assert.deepEqual(dropped.files, [file]);
	const originalFetch = globalThis.fetch;
	try {
		globalThis.fetch = (url, init) => {
			if (url === "/api/documents/powerpoint") return Promise.resolve(Response.json({ available: false }));
			const headers = new Headers(init?.headers);
			assert.equal(headers.get("x-cognera-render-slides"), "1");
			// Exercise the text-only fallback without a Next request cookie context.
			headers.delete("x-cognera-render-slides");
			return POST(new Request("http://localhost/api/documents/office", { ...init, headers }));
		};
		const result = await processAttachmentFiles([file], null, attachments => captured.push(...attachments));
		assert.deepEqual(result.errors, []);
		assert.equal(result.textCount, 0);
		assert.equal(captured.length, 1);
		const payload = studyAttachmentPayload(captured, "Teach me this");
		assert.match(payload.text, /Slide 1\nOpening example\nSpeaker notes:\nAsk why this happens\.\n\nSlide 2\nSecond & final/);
	} finally { globalThis.fetch = originalFetch; }
});

test("an image-only PowerPoint sends embedded PNG bytes and the slide-to-picture mapping", async () => {
	const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
	const parsed = await readOfficeAttachment(archive({
		"ppt/slides/slide1.xml": '<slide xmlns:r="urn:relationships"><blip r:embed="img1"/></slide>',
		"ppt/slides/_rels/slide1.xml.rels": '<Relationships><Relationship Id="img1" Type="urn:rel/image" Target="../media/image1.png"/></Relationships>',
		"ppt/media/image1.png": picture,
	}), "picture.pptx");
	const payload = studyAttachmentPayload([{ id: "deck", name: "picture.pptx", officeText: parsed.text, officeImages: parsed.images }], "Explain this picture");
	assert.match(payload.text, /Slide 1\n\nEmbedded picture numbers: 1/);
	assert.equal(payload.images[0]?.data, picture.toString("base64"));
});

test("Word paragraphs and Excel shared-string cells are readable", async () => {
	assert.equal(await officeText(archive({ "word/document.xml": slide("Word paragraph") }), "notes.docx"), "Word paragraph");
	assert.match(await officeText(archive({
		"xl/sharedStrings.xml": "<sst><si><t>Energy</t></si></sst>",
		"xl/worksheets/sheet1.xml": '<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row></worksheet>',
	}), "data.xlsx"), /A1: Energy\tB1: 42/);
});

test("a PowerPoint larger than 4 MB drops, uploads directly, and attaches a private study PDF", async () => {
	const id = "12345678-1234-1234-1234-123456789abc";
	const originalFetch = globalThis.fetch;
	const captured: StudyAttachment[] = [];
	const file = new File([new Uint8Array(5 * 1024 * 1024)], "lesson.pptx");
	const dropped = await collectDroppedAttachments({ items: [], files: [file] } as unknown as DataTransfer);
	assert.deepEqual(dropped.files, [file]);
	const uploadUrl = "https://storage.example.com/signed";
	const calls: string[] = [];
	try {
		globalThis.fetch = async (url, init) => {
			calls.push(String(url));
			if (url === uploadUrl) {
				assert.equal(init?.method, "PUT");
				assert.equal(init.body, file);
				return new Response(null, { status: 200 });
			}
			assert.equal(url, "/api/documents/powerpoint");
			const body = JSON.parse(String(init?.body));
			if (body.size) {
				assert.deepEqual(body, { size: file.size });
				return Response.json({ available: true, id, url: uploadUrl });
			}
			assert.deepEqual(body, { id });
			return Response.json({ renderedId: id, text: "Slide 1\nSpeaker notes:\nExplain the arrow." });
		};
		const result = await processAttachmentFiles([file], null, attachments => captured.push(...attachments));
		assert.deepEqual(calls, ["/api/documents/powerpoint", uploadUrl, "/api/documents/powerpoint"]);
		assert.deepEqual(result.errors, []);
		const payload = studyAttachmentPayload(captured, "Teach this deck");
		assert.ok(payload.text.includes(`[Study PDF ${id}: lesson.pptx]`));
		assert.match(payload.text, /Explain the arrow/);
		assert.deepEqual(payload.images, []);
	} finally { globalThis.fetch = originalFetch; }
});
