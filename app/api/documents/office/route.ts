import { FormBodyLimitError, readBoundedFormData } from "@/lib/bounded-form-data";
import { OFFICE_UPLOAD_LIMIT, officeFormat } from "@/lib/office-attachment";
import { readOfficeAttachment } from "@/lib/office-text";
import { renderPowerPoint } from "@/lib/powerpoint-render";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { STUDY_PDF_BUCKET } from "@/lib/study-pdf";
import { randomUUID } from "node:crypto";

export const runtime = "nodejs";
export const maxDuration = 180;
let rendering = false;

export async function POST(request: Request) {
	try {
		const form = await readBoundedFormData(request, OFFICE_UPLOAD_LIMIT + 16_384, request.signal);
		const file = form.get("file");
		if (!(file instanceof File) || !officeFormat(file.name))
			return Response.json({ error: "Choose a PPTX, DOCX, or XLSX file." }, { status: 400 });
		if (file.size > OFFICE_UPLOAD_LIMIT)
			return Response.json({ error: "Choose an Office file up to 4 MB, or export it as a PDF." }, { status: 413 });
		const bytes = Buffer.from(await file.arrayBuffer());
		if (officeFormat(file.name) === "pptx" && request.headers.get("x-cognera-render-slides") === "1") {
			const client = await createClient();
			if (client) {
				const { data: { user } } = await client.auth.getUser();
				if (!user) return Response.json({ error: "Sign in to attach PowerPoint slides." }, { status: 401 });
				const admin = createAdminClient();
				if (!admin || rendering) return Response.json({ error: "Slide rendering is unavailable or busy. Try again in a moment." }, { status: 503 });
				rendering = true;
				try {
					const source = await readOfficeAttachment(bytes, file.name, request.signal, false);
					const pdf = await renderPowerPoint(bytes, request.signal);
					const id = randomUUID();
					const { error } = await admin.storage.from(STUDY_PDF_BUCKET)
						.upload(`${user.id}/${id}.pdf`, pdf, { contentType: "application/pdf", cacheControl: "0" });
					if (error) {
						console.error("Rendered PowerPoint storage upload failed", error.name);
						throw new Error("Could not save the rendered deck.");
					}
					return Response.json({ renderedId: id, text: source.text }, { headers: { "Cache-Control": "no-store" } });
				} catch (error) {
					console.error("PowerPoint rendering failed", error instanceof Error ? error.name : "unknown error");
					return Response.json({ error: "Could not render all slides. Check that the PowerPoint opens without a password and try again." }, { status: 422 });
				} finally { rendering = false; }
			}
		}
		const result = await readOfficeAttachment(bytes, file.name, request.signal);
		return Response.json(result, { headers: { "Cache-Control": "no-store" } });
	} catch (error) {
		if (error instanceof FormBodyLimitError)
			return Response.json({ error: "Choose an Office file up to 4 MB, or export it as a PDF." }, { status: 413 });
		const message = error instanceof Error && /^(This document|This Office document|No readable text)/.test(error.message)
			? error.message : "Could not read this Office file. Open it without a password and save a new copy, or export it as a PDF.";
		return Response.json({ error: message }, { status: 400 });
	}
}
