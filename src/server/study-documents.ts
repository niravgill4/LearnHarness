import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { createAdminClient } from "../../lib/supabase/server.ts";
import { STUDY_PDF_BUCKET, STUDY_PDF_COUNT, STUDY_PDF_ID, STUDY_PDF_LIMIT } from "../../lib/study-pdf.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { preparePdf, searchPdf } from "../../lib/isolated-parse.ts";
import { readBody } from "../agent/tools/safe-fetch.ts";
import { CLOSED_MAX, STORAGE_FULL, withinStorage } from "../../lib/upload-limits.ts";

/** Every uploaded file the learner's own messages name, as [id, filename]. */
export function studyPdfMarkers(messages: readonly Pick<LhMessage, "role" | "content">[]) {
	const found: [string, string][] = [];
	for (const message of messages) {
		if (message.role !== "user") continue;
		const blocks = typeof message.content === "string"
			? [message.content]
			: message.content.flatMap(part => part.type === "text" ? [part.text] : []);
		for (const text of blocks) {
			for (const match of text.matchAll(/^\[Study PDF ([0-9a-f-]{36}): ([^\r\n\]]{1,255})\]$/gm)) {
				if (STUDY_PDF_ID.test(match[1]!)) found.push([match[1]!, match[2]!]);
			}
		}
	}
	return found;
}

export function studyPdfReferences(messages: readonly LhMessage[]) {
	return new Map([...new Map(studyPdfMarkers(messages))].slice(-STUDY_PDF_COUNT));
}

export function studyDocumentTools(messages: readonly LhMessage[], userId: string | null, vision: boolean): AgentTool<any>[] {
	if (!userId) return [];
	const available = studyPdfReferences(messages);
	if (!available.size) return [];
	const text = (value: string) => ({ type: "text" as const, text: value });
	const admin = createAdminClient();
	if (!admin) return [];
	const bucket = admin.storage.from(STUDY_PDF_BUCKET);
	return [{
		name: "study_pdf",
		label: "Study PDF",
		description: "Inspect uploaded study PDFs. Use a keyword to search across pages, or read up to four numbered pages at a time. Cite the filename and page. Image-only pages require a vision-capable tutor. Available: " + JSON.stringify(Object.fromEntries(available)),
		parameters: Type.Object({
			id: Type.String(),
			query: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
			first: Type.Optional(Type.Integer({ minimum: 1 })),
			last: Type.Optional(Type.Integer({ minimum: 1 })),
		}),
		async execute(_call, input, parentSignal) {
			const args = input as { id: string; query?: string; first?: number; last?: number };
			const deadline = AbortSignal.timeout(60_000);
			const signal = parentSignal ? AbortSignal.any([deadline, parentSignal]) : deadline;
			const name = available.get(args.id);
			if (!name) return { content: [text("Choose a PDF attached to this lesson.")], details: {} };
			let deleted = false;
			try {
				// Allows one file's overshoot: a finished conversion can pass the limit.
				if (!await withinStorage(admin, userId, -STUDY_PDF_LIMIT)) return { content: [text(STORAGE_FULL)], details: {} };
				const { data, error } = await bucket.createSignedUrl(`${userId}/${args.id}.pdf`, 90);
				if (error) return { content: [text("This PDF could not be loaded.")], details: {} };
				// Up to 50 MB, so it is only downloaded once it can be read.
				const bytes = async () => {
					const response = await fetch(data.signedUrl, { signal, cache: "no-store" });
					if (!response.ok) throw new Error("This PDF could not be loaded.");
					const body = await readBody(response, STUDY_PDF_LIMIT);
					deleted = body.byteLength <= CLOSED_MAX;
					if (deleted) throw new Error("This PDF was deleted.");
					return body;
				};
				if (args.query?.trim()) {
					const result = await searchPdf(bytes, args.query.trim(), signal);
					return { content: [text(JSON.stringify({ name, ...result }))], details: {} };
				}
				const first = args.first ?? 1;
				const result = await preparePdf(bytes, { first, last: args.last ?? first }, signal, vision);
				return {
					content: [text(`${name}, pages ${result.first}–${result.last} of ${result.total}\n${result.text?.slice(0, 30_000) || "No extractable text."}${vision ? "" : "\nThe current model can only read extracted text."}`), ...(result.images ?? [])],
					details: {},
				};
			} catch (error) {
				signal?.throwIfAborted();
				if (deleted) return { content: [text(`The learner deleted ${name}. Ask them to attach it again if it is needed.`)], details: {} };
				return { content: [text("Could not read this PDF or page range. Try a smaller range and make sure the file opens without a password.")], details: {} };
			}
		},
	}];
}
