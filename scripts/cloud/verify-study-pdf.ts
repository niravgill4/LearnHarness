import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { EnvHttpProxyAgent, fetch as proxyFetch } from "undici";
import { studyDocumentTools } from "../../src/server/study-documents";
import { STUDY_PDF_BUCKET } from "../../lib/study-pdf";
import { newUserMessage } from "../../src/core/native-messages";
import { studyAttachmentPayload } from "../../lib/file-attachments";
import { tinyPdf } from "../../tests/helpers/tiny-pdf";

const dispatcher = new EnvHttpProxyAgent();
globalThis.fetch = ((input: string, init: Parameters<typeof proxyFetch>[1] = {}) =>
	proxyFetch(input, { ...init, dispatcher, signal: init?.signal ?? AbortSignal.timeout(30_000) })) as unknown as typeof fetch;
const { PRODUCTION_APP_URL: app, NEXT_PUBLIC_SUPABASE_URL: url,
	NEXT_PUBLIC_SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
assert.ok(app && url && anon && key);
const admin = createClient(url, key, { auth: { persistSession: false } });
const browser = createClient(url, anon, { auth: { persistSession: false } });
const email = `pdf-upload-${randomUUID()}@example.com`;
const password = randomUUID();
let owner: string | undefined;
const bucket = admin.storage.from(STUDY_PDF_BUCKET);
try {
	const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
	assert.ifError(created.error);
	owner = created.data.user!.id;
	const session = await browser.auth.signInWithPassword({ email, password });
	assert.ifError(session.error);
	const token = Buffer.from(JSON.stringify(session.data.session)).toString("base64url");
	const cookie = `sb-${new URL(url).hostname.split(".")[0]}-auth-token=base64-${token}`;
	const pages = Array.from({ length: 8 }, (_, i) => ({ runs: [{ x: 80, y: 650, text: i === 7 ? "Angular momentum" : "Physics lesson" }] }));
	const pdf = tinyPdf(pages);
	// Insert a large comment before startxref. Existing object offsets stay valid.
	const start = Buffer.from(pdf).lastIndexOf("startxref");
	assert.ok(start > 0);
	const bytes = Buffer.concat([pdf.subarray(0, start), Buffer.from("%" + "x".repeat(5 * 1024 * 1024) + "\n"), pdf.subarray(start)]);
	const response = await fetch(`${app}/api/documents/upload`, {
		method: "POST", headers: { cookie, origin: new URL(app).origin, "Content-Type": "application/json" },
		body: JSON.stringify({ size: bytes.length }),
	});
	assert.equal(response.status, 200);
	const upload = await response.json() as { id: string; url: string };
	const saved = await fetch(upload.url, {
		method: "PUT", body: new Uint8Array(bytes), headers: { "x-upsert": "false", "Content-Type": "application/pdf", "Cache-Control": "max-age=0" },
	});
	if (!saved.ok) {
		const problem = await saved.json() as { error?: string; message?: string };
		throw new Error(`Storage upload returned ${saved.status}: ${problem.error} ${problem.message}`);
	}
	assert.ok((await browser.storage.from(STUDY_PDF_BUCKET).download(`${owner}/${upload.id}.pdf`)).error);
	const payload = studyAttachmentPayload([{ id: upload.id, name: "Course.pdf", pdf: { storedId: upload.id, total: 0 } }], "Teach me this PDF.");
	const messages = [newUserMessage(payload.text, payload.images)];
	assert.equal(typeof messages[0]?.content, "string");
	const [tool] = studyDocumentTools(messages, owner, true);
	assert.ok(tool);
	const result = await tool.execute("verification", { id: upload.id, query: "momentum" });
	assert.match(JSON.stringify(result.content), /"page":8|\\"page\\":8/);
	const read = await tool.execute("verification-page", { id: upload.id, first: 8 });
	assert.ok(read.content.some(part => part.type === "image"));
	console.log("PASS: signed-in production upload of a 5 MiB private PDF, page-eight search and rendering");
} finally {
	try {
		if (owner) {
			const files = await bucket.list(owner);
			assert.ifError(files.error);
			if (files.data.length) assert.ifError((await bucket.remove(files.data.map(file => `${owner}/${file.name}`))).error);
			assert.ifError((await admin.auth.admin.deleteUser(owner)).error);
		}
	} finally { await dispatcher.close(); }
}
