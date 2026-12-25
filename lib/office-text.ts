import { DOMParser } from "@xmldom/xmldom";
import { fromBuffer, type Entry, type ZipFile } from "yauzl";
import { posix } from "node:path";
import { officeFormat } from "./office-attachment.ts";
import type { ImageContent } from "@earendil-works/pi-ai";

const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_TEXT = 240_000;
type XmlDocument = ReturnType<DOMParser["parseFromString"]>;
const nodes = (root: Pick<XmlDocument, "getElementsByTagNameNS">, name: string) =>
	Array.from(root.getElementsByTagNameNS("*", name));
const textRuns = (root: Pick<XmlDocument, "getElementsByTagNameNS">) =>
	nodes(root, "t").map(node => node.textContent ?? "").join("");

export async function officeText(bytes: Buffer, name: string, signal?: AbortSignal) {
	return (await readOfficeAttachment(bytes, name, signal)).text;
}

export async function readOfficeAttachment(bytes: Buffer, name: string, signal?: AbortSignal, includePictures = true) {
	const format = officeFormat(name);
	if (!format) throw new Error("Choose a PPTX, DOCX, or XLSX file.");
	const zip = await new Promise<ZipFile>((resolve, reject) =>
		fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, file) => error ? reject(error) : resolve(file)));
	const paths = format === "docx" ? /^word\/document\.xml$/ :
		format === "pptx" ? /^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml|slides\/_rels\/slide\d+\.xml\.rels|notesSlides\/notesSlide\d+\.xml)$/ :
			/^xl\/(worksheets\/sheet\d+|sharedStrings)\.xml$/;
	const docs = new Map<string, XmlDocument>();
	const media = new Map<string, ImageContent>();
	const mediaPath = /^ppt\/media\/[^/]+\.(?:png|jpe?g)$/i;
	let mediaBytes = 0;
	let omittedImages = false;
	let expanded = 0;
	let archiveBytes = 0;
	let archiveEntries = 0;
	const parser = new DOMParser();
	try {
		await new Promise<void>((resolve, reject) => {
			const abort = () => reject(signal?.reason);
			signal?.addEventListener("abort", abort, { once: true });
			zip.once("error", reject);
			zip.once("end", () => { signal?.removeEventListener("abort", abort); resolve(); });
			zip.on("entry", (entry: Entry) => {
				if (!includePictures && (++archiveEntries > 4000 || (archiveBytes += entry.uncompressedSize) > 128 * 1024 * 1024)) {
					reject(new Error("This PowerPoint expands beyond the rendering limit."));
					return;
				}
				const picture = includePictures && format === "pptx" && mediaPath.test(entry.fileName);
				if (!paths.test(entry.fileName) && !picture) { zip.readEntry(); return; }
				if (picture && (media.size >= 24 || mediaBytes + entry.uncompressedSize > 1_500_000)) {
					omittedImages = true;
					zip.readEntry();
					return;
				}
				if (expanded + entry.uncompressedSize > MAX_XML_BYTES || docs.size >= 1000) {
					reject(new Error("This Office document is too complex to read. Split it into smaller files."));
					return;
				}
				zip.openReadStream(entry, (error, stream) => {
					if (error) { reject(error); return; }
					const chunks: Buffer[] = [];
					stream.on("data", (chunk: Buffer) => {
						expanded += chunk.length;
						if (expanded > MAX_XML_BYTES) stream.destroy(new Error("This Office document expands beyond the reading limit."));
						else chunks.push(chunk);
					});
					stream.once("error", reject);
					stream.once("end", () => {
						try {
							const data = Buffer.concat(chunks);
							if (picture) {
								const mimeType = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "image/png"
									: data[0] === 255 && data[1] === 216 && data[2] === 255 ? "image/jpeg" : null;
								if (mimeType) {
									media.set(entry.fileName, { type: "image", mimeType, data: data.toString("base64") });
									mediaBytes += data.length;
								} else omittedImages = true;
								zip.readEntry();
								return;
							}
							const xml = data.toString("utf8");
							if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("The document contains unsupported XML declarations.");
							docs.set(entry.fileName, parser.parseFromString(xml, "application/xml"));
							zip.readEntry();
						} catch (cause) { reject(cause); }
					});
				});
			});
			if (signal?.aborted) abort();
			else zip.readEntry();
		});
	} finally { zip.close(); }
	const numbered = (pattern: RegExp) => [...docs].flatMap(([path, doc]) => {
		const match = pattern.exec(path);
		return match ? [{ number: Number(match[1]), doc }] : [];
	}).sort((a, b) => a.number - b.number);
	const paragraphs = (doc: XmlDocument) => nodes(doc, "p").map(textRuns).filter(Boolean).join("\n");
	let content: string;
	const images: ImageContent[] = [];
	const imageNumbers = new Map<string, number>();
	if (format === "pptx") {
		const presentation = docs.get("ppt/presentation.xml");
		const rels = docs.get("ppt/_rels/presentation.xml.rels");
		const targets = new Map(rels ? nodes(rels, "Relationship").map(rel => [rel.getAttribute("Id"), rel.getAttribute("Target")]) : []);
		const resolvePart = (directory: string, target: string) => target.startsWith("/") ? target.slice(1) : posix.normalize(posix.join(directory, target));
		const ordered = presentation && rels ? nodes(presentation, "sldId").flatMap((slide, i) => {
			const id = Array.from(slide.attributes).find(attr => attr.localName === "id" && attr.namespaceURI)?.value;
			const target = id && targets.get(id);
			const path = target ? resolvePart("ppt", target) : "";
			const doc = /^ppt\/slides\/slide\d+\.xml$/.test(path) && docs.get(path);
			return doc ? [{ number: i + 1, doc, path }] : [];
		}) : numbered(/^ppt\/slides\/slide(\d+)\.xml$/).map(slide => ({ ...slide, path: `ppt/slides/slide${slide.number}.xml` }));
		content = ordered.map(({ number, doc, path }) => {
			const slideRels = docs.get(`ppt/slides/_rels/${posix.basename(path)}.rels`);
			const noteTarget = slideRels && nodes(slideRels, "Relationship").find(rel => rel.getAttribute("Type")?.endsWith("/notesSlide"))?.getAttribute("Target");
			const notes = noteTarget ? docs.get(resolvePart("ppt/slides", noteTarget)) : undefined;
			const body = paragraphs(doc);
			const speakerNotes = notes && paragraphs(notes);
			const slideImages = new Set<number>();
			const pictureTargets = new Map((slideRels ? nodes(slideRels, "Relationship") : [])
				.filter(rel => rel.getAttribute("Type")?.endsWith("/image") && rel.getAttribute("TargetMode") !== "External")
				.map(rel => [rel.getAttribute("Id"), rel.getAttribute("Target")]));
			for (const blip of nodes(doc, "blip")) {
				if (!includePictures) break;
				const id = Array.from(blip.attributes).find(attr => attr.localName === "embed" && attr.namespaceURI)?.value;
				const target = id && pictureTargets.get(id);
				if (!target) { omittedImages = true; continue; }
				const key = resolvePart("ppt/slides", target);
				const image = media.get(key);
				if (!image) { omittedImages = true; continue; }
				if (!imageNumbers.has(key)) imageNumbers.set(key, images.push(image));
				slideImages.add(imageNumbers.get(key)!);
			}
			return body || speakerNotes || slideImages.size
				? `Slide ${number}\n${body}${speakerNotes ? `\nSpeaker notes:\n${speakerNotes}` : ""}${slideImages.size ? `\nEmbedded picture numbers: ${[...slideImages].join(", ")}` : ""}` : "";
		}).filter(Boolean).join("\n\n");
	} else if (format === "docx") {
		const doc = docs.get("word/document.xml");
		content = doc ? paragraphs(doc) : "";
	} else {
		const sharedDoc = docs.get("xl/sharedStrings.xml");
		const shared = sharedDoc ? nodes(sharedDoc, "si").map(textRuns) : [];
		content = numbered(/^xl\/worksheets\/sheet(\d+)\.xml$/).map(({ number, doc }) => {
			const rows = nodes(doc, "row").map(row => nodes(row, "c").map(cell => {
				const value = nodes(cell, "v")[0]?.textContent ?? "";
				const address = cell.getAttribute("r");
				const decoded = cell.getAttribute("t") === "s" ? shared[Number(value)] ?? "" : value || textRuns(cell);
				return decoded ? `${address ?? ""}: ${decoded}` : "";
			}).filter(Boolean).join("\t")).filter(Boolean).join("\n");
			return rows ? `Sheet ${number}\n${rows}` : "";
		}).filter(Boolean).join("\n\n");
	}
	if (!content.trim() && includePictures) throw new Error("No readable text found. Export it as a PDF to include visual content.");
	if (content.length > MAX_TEXT) throw new Error("This document contains too much text for one attachment. Split it into smaller files.");
	return { text: content, images, omittedImages };
}
