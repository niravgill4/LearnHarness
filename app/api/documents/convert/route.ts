import { createPluginDocumentConverter } from "@/src/server";
import { preparePdf } from "@/lib/isolated-parse";
import { PDF_ATTACHMENT_MAX_BYTES } from "@/lib/pdf-attachment-limits";
import { FormBodyLimitError, readBoundedFormData } from "@/lib/bounded-form-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const converter = createPluginDocumentConverter();
let attachmentBusy = false;

export async function POST(request: Request) {
	try {
		if (request.headers.get("x-cognera-pdf-attachment") === "1") {
			if (attachmentBusy) return Response.json({ error: "PDF preparation is busy. Try attaching again." }, { status: 409 });
			attachmentBusy = true;
			try {
				const form = await readBoundedFormData(request, PDF_ATTACHMENT_MAX_BYTES + 16_384, request.signal);
				const file = form.get("file");
				if (!(file instanceof File) || file.size > PDF_ATTACHMENT_MAX_BYTES)
					return Response.json({ error: "Choose a PDF under 4 MB." }, { status: 400 });
				const range = form.has("first") || form.has("last") ? { first: Number(form.get("first")), last: Number(form.get("last")) } : null;
				if (range && (!Number.isSafeInteger(range.first) || !Number.isSafeInteger(range.last)))
					return Response.json({ error: "Enter whole page numbers." }, { status: 400 });
				const result = await preparePdf(new Uint8Array(await file.arrayBuffer()), range, request.signal);
				const response = JSON.stringify(result);
				if (Buffer.byteLength(response) > 3 * 1024 * 1024)
					return Response.json({ error: "These pages are too detailed to attach together. Try uploading a smaller page range." }, { status: 413 });
				return new Response(response, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
			} catch (error) {
				if (error instanceof FormBodyLimitError)
					return Response.json({ error: "This PDF exceeds the 4 MB upload limit." }, { status: 413 });
				return Response.json({ error: "Could not prepare this PDF. Check that it opens without a password and that the selected page range is valid." }, { status: 400 });
			} finally { attachmentBusy = false; }
		}
		const controller = new AbortController();
		const result = await converter.convert(request, controller.signal);
		return Response.json(result);
	} catch (err: any) {
		return Response.json(
			{ error: err.message || "Failed to convert document" },
			{ status: err.statusCode || 400 }
		);
	}
}
