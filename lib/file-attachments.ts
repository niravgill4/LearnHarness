import type { ImageContent } from "@earendil-works/pi-ai";
import { PDF_ATTACHMENT_MAX_BYTES } from "./pdf-attachment-limits";
import { STUDY_PDF_COUNT, STUDY_PDF_LIMIT } from "./study-pdf";
import { OFFICE_UPLOAD_LIMIT, POWERPOINT_LIMIT, POWERPOINT_MIME, officeFormat } from "./office-attachment";

export interface AttachedImage {
	id: string;
	name: string;
	data: string; // Base64 without data: URL prefix
	mimeType: string;
}

export interface AttachedPdf {
	id: string;
	name: string;
	pdf: {
		total: number;
		storedId?: string;
		renderedSlides?: boolean;
		sourceText?: string;
		file?: File;
		pages?: { first: number; last: number; text: string; images: ImageContent[] };
		textOnly?: boolean;
	};
}
export interface AttachedOffice {
	id: string;
	name: string;
	officeText: string;
	officeImages?: ImageContent[];
	omittedImages?: boolean;
	textOnly?: boolean;
}
export type StudyAttachment = AttachedImage | AttachedPdf | AttachedOffice;

/** Sends the file to its signed address. A failure is reported so the space it
 * was holding is free again straight away. */
async function sendFile(url: string, file: File, type: string, failure: string, release: () => Promise<unknown>) {
	const uploaded = await fetch(url, {
		method: "PUT", body: file,
		headers: { "x-upsert": "false", "Content-Type": type, "Cache-Control": "max-age=0" },
	}).catch(() => null);
	if (uploaded?.ok) return;
	await release().catch(() => null);
	throw new Error(failure);
}

async function uploadStudyPdf(file: File): Promise<AttachedPdf["pdf"]> {
	if (file.size > STUDY_PDF_LIMIT) throw new Error("This PDF exceeds the 50 MB upload limit.");
	const response = await fetch("/api/documents/upload", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ size: file.size }),
	});
	const result = await response.json();
	if (!response.ok) throw new Error(result.error ?? "Could not start PDF upload.");
	if (!result.available) return loadPdfAttachment(file);
	await sendFile(result.url, file, "application/pdf", "Could not upload this PDF. Please retry.", () => fetch("/api/documents/upload", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ release: result.id }),
	}));
	return { total: 0, storedId: result.id };
}

async function uploadPowerPoint(file: File): Promise<AttachedPdf["pdf"] | null> {
	if (file.size > POWERPOINT_LIMIT) throw new Error("This PowerPoint exceeds the 50 MB upload limit.");
	const send = (body: object, signal?: AbortSignal) => fetch("/api/documents/powerpoint", {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
	});
	const response = await send({ size: file.size });
	const start = await response.json();
	if (!response.ok) throw new Error(start.error ?? "Could not start PowerPoint upload.");
	if (!start.available) return null;
	await sendFile(start.url, file, POWERPOINT_MIME, "Could not upload this PowerPoint. Please retry.", () => send({ release: start.id }));

	const timeout = AbortSignal.timeout(650_000);
	while (!timeout.aborted) {
		const status = await send({ id: start.id }, timeout).catch(() => null);
		if (status?.ok && status.status !== 202) {
			const result = await status.json();
			if (typeof result.renderedId === "string" && typeof result.text === "string")
				return { total: 0, storedId: result.renderedId, renderedSlides: true, sourceText: result.text };
			throw new Error("The slides could not be attached. Please retry.");
		}
		if (status && !status.ok && status.status < 500) {
			const result = await status.json().catch(() => null);
			throw new Error(result?.error ?? "Could not render this PowerPoint.");
		}
		if (!timeout.aborted) await new Promise(resolve => setTimeout(resolve, 3_000));
	}
	throw new Error("Slide rendering took too long. Please attach the deck again.");
}

export async function loadPdfAttachment(file: File, range?: { first: number; last: number }): Promise<AttachedPdf["pdf"]> {
	if (file.size > PDF_ATTACHMENT_MAX_BYTES) throw new Error("This PDF exceeds the 4 MB upload limit.");
	const form = new FormData();
	form.append("file", file);
	if (range) {
		form.set("first", String(range.first));
		form.set("last", String(range.last));
	}
	const response = await fetch("/api/documents/convert", {
		method: "POST", body: form, headers: { "x-cognera-pdf-attachment": "1" },
	});
	const result = await response.json();
	if (!response.ok) throw new Error(result.error ?? "Could not read this PDF.");
	if (result.requiresRange) return { total: result.total, file };
	return { total: result.total, pages: result };
}

export function studyAttachmentPayload(attachments: readonly StudyAttachment[], text: string) {
	if (attachments.filter(attachment => "pdf" in attachment).length > STUDY_PDF_COUNT)
		throw new Error("Attach up to 10 PDFs at a time.");
	const parts = [text];
	const images: ImageContent[] = [];
	for (const attachment of attachments) {
		if ("pdf" in attachment) {
			if (attachment.pdf.storedId) {
				parts.push(`[Study PDF ${attachment.pdf.storedId}: ${attachment.name.replace(/[\r\n\[\]]/g, " ").slice(0, 255)}]`);
				if (attachment.pdf.renderedSlides) {
					parts.push(`This PowerPoint is available as rendered slides through the study_pdf tool. Each PDF page represents a slide.\n${attachment.pdf.sourceText ?? ""}`);
				}
				continue;
			}
			const { pages, total, textOnly } = attachment.pdf;
			if (!pages) throw new Error("Choose a page range for each PDF before sending.");
			parts.push(`[PDF: ${attachment.name}, pages ${pages.first}–${pages.last} of ${total}${textOnly ? ", text only" : `; rendered page images ${images.length + 1}–${images.length + pages.images.length}`}]\n${pages.text}`);
			if (!textOnly) images.push(...pages.images);
		} else if ("officeText" in attachment) {
			const pictures = attachment.textOnly ? [] : attachment.officeImages ?? [];
			const imageNote = pictures.length
				? `; embedded pictures correspond to message images ${images.length + 1}–${images.length + pictures.length}, in picture-number order`
				: "";
			parts.push(`[Document: ${attachment.name.replace(/[\r\n\[\]]/g, " ")}${imageNote}]\n${attachment.officeText}`);
			images.push(...pictures);
		} else {
			images.push({ type: "image", data: attachment.data, mimeType: attachment.mimeType });
		}
	}
	return { text: parts.filter(Boolean).join("\n\n"), images };
}

export const INSERT_TEXT_EVENT = "lh:insert-text";
export const ATTACH_IMAGE_EVENT = "lh:attach-image";
export const ATTACHMENT_PREPARATION_EVENT = "lh:attachment-preparation";

export function isImageFile(file: File): boolean {
	if (file.type.startsWith("image/")) return true;
	return /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name);
}

export function isTextFile(file: File): boolean {
	if (file.type.startsWith("text/")) return true;
	return /\.(txt|md|markdown|json|csv|tsv|js|jsx|ts|tsx|py|html|css|scss|xml|yaml|yml|sql|rs|go|c|cpp|h|hpp|sh|bash|zsh)$/i.test(file.name);
}

export function isPdfFile(file: File): boolean {
	if (file.type === "application/pdf") return true;
	return /\.pdf$/i.test(file.name);
}

/** Capture entries before the drop event's data store becomes inaccessible. */
export async function collectDroppedAttachments(transfer: DataTransfer) {
	const roots = Array.from(transfer.items).filter(item => item.kind === "file").map(item => ({
		entry: item.webkitGetAsEntry?.(), file: item.getAsFile(),
	}));
	const fallback = Array.from(transfer.files);
	const files: File[] = [];
	let scanned = 0;
	let bytes = 0;
	let skipped = 0;
	let limited = false;
	const atLimit = () => scanned >= 500 || files.length >= 25;
	function add(file: File) {
		const pdf = isPdfFile(file);
		const powerpoint = officeFormat(file.name) === "pptx";
		const directUpload = pdf || powerpoint;
		if ((!isImageFile(file) && !pdf && !isTextFile(file) && !officeFormat(file.name)) ||
			(directUpload ? file.size > (powerpoint ? POWERPOINT_LIMIT : STUDY_PDF_LIMIT)
				: file.size > OFFICE_UPLOAD_LIMIT || bytes + file.size > 8 * 1024 * 1024)) {
			skipped++;
			return;
		}
		files.push(file);
		if (!directUpload) bytes += file.size;
	}
	async function visit(entry: FileSystemEntry) {
		if (atLimit()) { limited = true; return; }
		scanned++;
		if (entry.name.startsWith(".") || entry.name === "node_modules") { skipped++; return; }
		try {
			if (entry.isFile) {
				add(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)));
			} else if (entry.isDirectory) {
				const reader = (entry as FileSystemDirectoryEntry).createReader();
				while (!atLimit()) {
					const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
					if (!batch.length) return;
					for (const child of batch) {
						if (atLimit()) break;
						await visit(child);
					}
				}
				limited = true;
			}
		} catch { skipped++; }
	}
	for (const { entry, file } of roots.length ? roots : fallback.map(file => ({ entry: null, file }))) {
		if (atLimit()) { limited = true; break; }
		if (entry) await visit(entry);
		else if (file) { scanned++; add(file); }
		else skipped++;
	}
	return { files, skipped, limited };
}

export async function processAttachmentFiles(
	files: FileList | File[],
	targetElement: HTMLElement | null,
	onImagesAttached?: (images: StudyAttachment[]) => void,
): Promise<{ imageCount: number; textCount: number; errors: string[] }> {
	const fileList = Array.from(files);
	const preparingDocument = fileList.some(file => isPdfFile(file) || officeFormat(file.name));
	const notify = (delta: number) => targetElement?.dispatchEvent(new CustomEvent(ATTACHMENT_PREPARATION_EVENT, { detail: delta }));
	if (preparingDocument) notify(1);
	try {
		return await readAttachmentFiles(fileList, targetElement, onImagesAttached);
	} finally {
		if (preparingDocument) notify(-1);
	}
}

async function readAttachmentFiles(
	fileList: File[],
	targetElement: HTMLElement | null,
	onImagesAttached?: (images: StudyAttachment[]) => void,
) {
	const newImages: StudyAttachment[] = [];
	const errors: string[] = [];
	let textCount = 0;

	for (const file of fileList) {
		if (isImageFile(file)) {
			try {
				const picture = await shrinkPhoto(file);
				const base64Data = await readImageAsBase64(picture);
				const mimeType = picture.type || "image/png";
				newImages.push({
					id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
					name: file.name,
					data: base64Data,
					mimeType,
				});
			} catch (err) {
				console.error("Failed to read image file", file.name, err);
			}
		} else if (isPdfFile(file)) {
			try {
				newImages.push({ id: crypto.randomUUID(), name: file.name, pdf: await uploadStudyPdf(file) });
			} catch (err) {
				errors.push(`${file.name}: ${err instanceof Error ? err.message : "Could not read this PDF."}`);
			}
		} else if (officeFormat(file.name)) {
			try {
				if (officeFormat(file.name) === "pptx") {
					const pdf = await uploadPowerPoint(file);
					if (pdf) {
						newImages.push({ id: crypto.randomUUID(), name: file.name, pdf });
						continue;
					}
				}
				if (file.size > OFFICE_UPLOAD_LIMIT) throw new Error("Office files can be up to 4 MB. Export larger files as PDF.");
				const body = new FormData();
				body.append("file", file);
				const response = await fetch("/api/documents/office", {
					method: "POST", body,
					...(officeFormat(file.name) === "pptx" ? { headers: { "x-cognera-render-slides": "1" } } : {}),
				});
				const result = await response.json();
				if (!response.ok || typeof result.text !== "string") throw new Error(result.error ?? "Could not read this Office file.");
				const id = crypto.randomUUID();
				if (typeof result.renderedId === "string") {
					newImages.push({ id, name: file.name, pdf: { total: 0, storedId: result.renderedId, renderedSlides: true, sourceText: result.text } });
				} else {
					newImages.push({ id, name: file.name, officeText: result.text, officeImages: result.images, omittedImages: result.omittedImages });
				}
			} catch (cause) {
				errors.push(`${file.name}: ${cause instanceof Error ? cause.message : "Could not read the document."}`);
			}
		} else if (isTextFile(file)) {
			try {
				const text = await file.text();
				const ext = file.name.split(".").pop() ?? "";
				const formattedText = `\n\n[File: ${file.name}]\n\`\`\`${ext}\n${text.trim()}\n\`\`\`\n`;
				textCount++;
				if (targetElement) {
					targetElement.dispatchEvent(
						new CustomEvent(INSERT_TEXT_EVENT, { detail: formattedText, bubbles: true })
					);
				}
			} catch (err) {
				console.error("Failed to read text file", file.name, err);
			}
		} else {
			errors.push(`${file.name}: This format can’t be read. Try exporting it as PDF, PPTX, DOCX, XLSX, or plain text.`);
		}
	}

	if (newImages.length > 0) {
		if (onImagesAttached) {
			onImagesAttached(newImages);
		}
		else if (targetElement?.isConnected) {
			targetElement.dispatchEvent(
				new CustomEvent(ATTACH_IMAGE_EVENT, { detail: newImages, bubbles: true })
			);
		}
	}

	return { imageCount: newImages.length, textCount, errors };
}

/** Photos larger than this are made smaller before they are sent: the hosted
 * site refuses a message over 4.5 MB. */
const SHRINK_ABOVE_BYTES = 1024 * 1024;
/** The longest side the tutor is shown anyway. */
const SHRUNK_SIDE = 2000;

/** A smaller JPEG copy of a large photo; anything else, or a photo this browser
 * cannot redraw, comes back unchanged. */
async function shrinkPhoto(file: File): Promise<Blob> {
	if (file.size <= SHRINK_ABOVE_BYTES || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
	try {
		// Turned the way the camera held it, as the browser shows it.
		const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
		try {
			const scale = Math.min(1, SHRUNK_SIDE / Math.max(bitmap.width, bitmap.height));
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
			const context = canvas.getContext("2d");
			if (!context) return file;
			// JPEG has no see-through parts; they would turn black.
			context.fillStyle = "#fff";
			context.fillRect(0, 0, canvas.width, canvas.height);
			context.imageSmoothingQuality = "high";
			context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
			const smaller = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
			return smaller && smaller.size < file.size ? smaller : file;
		} finally { bitmap.close(); }
	} catch { return file; }
}

function readImageAsBase64(file: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => {
			const result = reader.result as string;
			const commaIndex = result.indexOf(",");
			resolve(commaIndex !== -1 ? result.slice(commaIndex + 1) : result);
		};
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}
