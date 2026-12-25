// Parses one uploaded document and exits. isolated-parse.ts starts this with a
// memory cap, a deadline and no server settings; the bytes arrive on stdin.
// Node strips the types of the .ts files it imports.
const job = JSON.parse(process.argv[2]);
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const bytes = Buffer.concat(chunks);
let reply;
try {
	if (job.kind === "office") {
		const { readOfficeAttachment } = await import("./office-text.ts");
		reply = { ok: true, result: await readOfficeAttachment(bytes, job.name, undefined, job.includePictures) };
	} else {
		const { preparePdfAttachment, searchStudyPdf } = await import("../src/agent/subagents/pdf-ops.ts");
		const data = new Uint8Array(bytes);
		reply = { ok: true, result: job.kind === "pdf-search"
			? await searchStudyPdf(data, job.query)
			: await preparePdfAttachment(data, job.range, undefined, job.render) };
	}
} catch (error) {
	reply = { ok: false, message: error instanceof Error ? error.message : "Could not read this document." };
}
process.stdout.write(JSON.stringify(reply), () => process.exit(0));
