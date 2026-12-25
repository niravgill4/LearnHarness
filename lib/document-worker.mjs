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
		const pdf = await import("../src/agent/subagents/pdf-ops.ts");
		const data = new Uint8Array(bytes);
		let result;
		if (job.kind === "pdf-search") result = await pdf.searchStudyPdf(data, job.query);
		else if (job.kind === "pdf-markdown") result = await pdf.convertPdf(data, job.maxPages);
		else if (job.kind === "pdf") result = await pdf.preparePdfAttachment(data, job.range, undefined, job.render);
		else if (job.op === "probe") result = await pdf.pdfProbe(job.path).then(() => null);
		else if (job.op === "info") result = await pdf.pdfInfo(job.path);
		else if (job.op === "extract") result = await pdf.pdfExtract(job.path, job.pages);
		else result = (await pdf.pdfSearch(job.path, job.query, { literal: true })).hits;
		reply = { ok: true, result };
	}
} catch (error) {
	reply = { ok: false, message: error instanceof Error ? error.message : "Could not read this document." };
}
process.stdout.write(JSON.stringify(reply), () => process.exit(0));
