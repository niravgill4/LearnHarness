/** Work that can use hundreds of megabytes (documents, photos, figures, web pages
 * and slide conversions) runs in a child process with its own memory cap and
 * deadline, one at a time. */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PdfConversion, pdfExtract, pdfInfo, pdfSearch, preparePdfAttachment, searchStudyPdf } from "../src/agent/subagents/pdf-ops.ts";
import type { ResizedImage } from "../src/agent/image-processing/types.ts";
import type { pageMarkdown } from "../src/agent/tools/page-markdown.ts";
import type { SimReport } from "../src/sim-kit/check.ts";
import type { readOfficeAttachment } from "./office-text.ts";

const HEAP_MB = 512;
/** The heap flag does not count image, stream or canvas buffers; this does. */
const MEMORY_MB = 600;
/** A photo at the 50 megapixel limit needs about 1,100 MB while it is turned upright. */
const PHOTO_MEMORY_MB = 1400;
const DEADLINE_MS = 20_000;
/** For jobs that read every page of a long document. */
const WHOLE_DOCUMENT_DEADLINE_MS = 60_000;
const WATCH_MS = 50;
const MAX_WAITING = 8;

/** One at a time, so the children never add up past the server's memory. Lives on
 * globalThis because routes may each load their own copy of this module. */
type Turns = { taken: boolean; waiting: (() => void)[] };
const turns = ((globalThis as typeof globalThis & { __lhIsolatedTurns?: Turns }).__lhIsolatedTurns ??= { taken: false, waiting: [] });

/** Resolves with how to end the turn. A patient caller joins the queue however long it is. */
async function takeTurn(signal?: AbortSignal, patient = false): Promise<() => void> {
	signal?.throwIfAborted();
	if (turns.taken) {
		if (!patient && turns.waiting.length >= MAX_WAITING) throw new Error("Document reading is busy. Try attaching again.");
		await new Promise<void>((resolve, reject) => {
			const start = () => { signal?.removeEventListener("abort", leave); resolve(); };
			const leave = () => { turns.waiting.splice(turns.waiting.indexOf(start), 1); reject(signal!.reason); };
			turns.waiting.push(start);
			signal?.addEventListener("abort", leave, { once: true });
		});
	}
	turns.taken = true;
	// Finished work hands its turn to the next one in line.
	return () => { const next = turns.waiting.shift(); if (next) next(); else turns.taken = false; };
}

interface Cap {
	deadlineMs: number;
	memoryMB: number;
	signal?: AbortSignal;
	/** Also stop the child once it has used almost no CPU for this long. */
	stallMs?: number;
	cwd?: string;
	/** Added to the child's otherwise empty settings. */
	env?: Record<string, string>;
}

/** Runs one Node child and returns its output. It gets none of the server's
 * settings, and is killed at the deadline, on abort, or once its real memory
 * passes the cap (read from /proc, so on Linux, where the hosted site runs). The
 * error carries its stderr, and overMemory or stalled when that was the reason. */
export function runCapped(args: string[], input: Uint8Array, options: Cap): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		let overMemory = false;
		let stalled = false;
		let lastWork = 0;
		let idleChecks = 0;
		const child = execFile(process.execPath, args, {
			timeout: options.deadlineMs, killSignal: "SIGKILL", signal: options.signal, maxBuffer: 24 * 1024 * 1024, cwd: options.cwd,
			env: {
				NODE_ENV: "production", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
				...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
				...options.env,
			},
		}, (error, stdout, stderr) => {
			clearInterval(watch);
			if (error) reject(Object.assign(error, { stderr, overMemory, stalled }));
			else resolve(stdout);
		});
		const watch = setInterval(() => {
			try {
				const kilobytes = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1];
				if (Number(kilobytes) > options.memoryMB * 1024) overMemory ||= child.kill("SIGKILL");
				if (!options.stallMs) return;
				// User and system time, in hundredths of a second. Counting checks
				// instead of time allows for a server that is itself paused.
				const fields = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ").at(-1)!.split(" ");
				const work = Number(fields[11]) + Number(fields[12]);
				if (work > lastWork + 20) { lastWork = work; idleChecks = 0; }
				else if (++idleChecks * WATCH_MS >= options.stallMs) stalled ||= child.kill("SIGKILL");
			} catch { /* no /proc here, or the child has just exited */ }
		}, WATCH_MS);
		// The child may be killed before it has read everything.
		child.stdin?.on("error", () => {});
		child.stdin?.end(input);
	});
}

/** runCapped, once everything ahead of it has finished. The input may be a
 * function, so that large files are only loaded when their turn comes. */
export async function runAlone(args: string[], input: Uint8Array | (() => Promise<Uint8Array>), options: Cap & { patient?: boolean }): Promise<string> {
	const done = await takeTurn(options.signal, options.patient);
	try { return await runCapped(args, typeof input === "function" ? await input() : input, options); }
	finally { done(); }
}

type Input = Parameters<typeof runAlone>[1];
type ParseOptions = Partial<Cap> & { patient?: boolean; tooComplex?: string };

async function parse<T>(job: object, input: Input, { tooComplex, ...options }: ParseOptions = {}): Promise<T> {
	const worker = join(/* turbopackIgnore: true */ process.cwd(), "lib", "document-worker.mjs");
	let started = false;
	const output = await runAlone([`--max-old-space-size=${HEAP_MB}`, worker, JSON.stringify(job)], async () => {
		const bytes = typeof input === "function" ? await input() : input;
		started = true;
		return bytes;
	}, { deadlineMs: DEADLINE_MS, memoryMB: MEMORY_MB, ...options }).catch(error => {
		options.signal?.throwIfAborted();
		if (!started) throw error;
		throw new Error(tooComplex ?? "This document is too complex to read. Split it into smaller files.");
	});
	const reply = JSON.parse(output) as { ok: true; result: T } | { ok: false; message: string };
	if (!reply.ok) throw new Error(reply.message);
	return reply.result;
}

export function parseOffice(bytes: Uint8Array, name: string, signal?: AbortSignal, includePictures = true) {
	return parse<Awaited<ReturnType<typeof readOfficeAttachment>>>({ kind: "office", name, includePictures }, bytes, { signal });
}

export function preparePdf(bytes: Input, range: { first: number; last: number } | null, signal?: AbortSignal, render = true) {
	return parse<Awaited<ReturnType<typeof preparePdfAttachment>>>({ kind: "pdf", range, render }, bytes, { signal });
}

export function searchPdf(bytes: Input, query: string, signal?: AbortSignal) {
	return parse<Awaited<ReturnType<typeof searchStudyPdf>>>({ kind: "pdf-search", query }, bytes, { signal });
}

/** pdf-ops' convertPdf, run in the child. */
export function convertPdf(bytes: Uint8Array, maxPages: number, options?: { signal?: AbortSignal }) {
	return parse<PdfConversion>({ kind: "pdf-markdown", maxPages }, bytes, { signal: options?.signal, deadlineMs: WHOLE_DOCUMENT_DEADLINE_MS });
}

/** pdf-ops' reading of a PDF already on disk; the child opens the file itself. */
function parseFile<T>(job: { op: "probe" | "info" | "extract" | "search"; path: string; pages?: string; query?: string }) {
	return parse<T>({ kind: "pdf-file", ...job }, new Uint8Array(), { deadlineMs: WHOLE_DOCUMENT_DEADLINE_MS });
}
export const probePdfFile = (path: string) => parseFile<null>({ op: "probe", path });
export const pdfFileInfo = (path: string) => parseFile<Awaited<ReturnType<typeof pdfInfo>>>({ op: "info", path });
export const extractPdfFile = (path: string, pages: string) =>
	parseFile<Awaited<ReturnType<typeof pdfExtract>>>({ op: "extract", path, pages });
/** Literal text search; the hits only. */
export const searchPdfFile = (path: string, query: string) =>
	parseFile<Awaited<ReturnType<typeof pdfSearch>>["hits"]>({ op: "search", path, query });

/** Fits a photo to the model's limits; null when it cannot. */
export function resizePhoto(bytes: Uint8Array, mimeType: string, resize?: object, patient = false) {
	return parse<ResizedImage | null>({ kind: "photo", mimeType, resize }, bytes, { memoryMB: PHOTO_MEMORY_MB, patient });
}

/** Draws an SVG as a PNG. Patient: a figure is one step of a longer job. */
export async function drawSvg(svg: string, width: number) {
	return Buffer.from(await parse<string>({ kind: "svg", width }, Buffer.from(svg),
		{ patient: true, tooComplex: "This figure is too large or complex to draw. Make it smaller or simpler." }), "base64");
}

/** The readable part of a web page as Markdown, or null when there is none. */
export function readPage(html: string, signal?: AbortSignal) {
	return parse<ReturnType<typeof pageMarkdown>>({ kind: "page" }, Buffer.from(html),
		{ patient: true, signal, tooComplex: "This page is too complex to read" });
}

const SIM_TOO_HEAVY = "The simulation needs too much time or memory. Use fewer objects or shorter loops.";
/** Runs an AI-written simulation script and its worked examples (sim-check.ts).
 * It is one step of a longer job, so it waits its turn however long the line is. */
export async function proveSim(code: string, signal?: AbortSignal): Promise<SimReport> {
	try { return await parse<SimReport>({ kind: "sim" }, Buffer.from(code), { signal, patient: true, deadlineMs: 30_000, tooComplex: SIM_TOO_HEAVY }); }
	catch (error) {
		// Something for the author to fix, not a failure of the check.
		if (!(error instanceof Error) || error.message !== SIM_TOO_HEAVY) throw error;
		return { ok: false, problems: [SIM_TOO_HEAVY], notes: [], tests: { passed: 0, total: 0 }, controls: [], readouts: [], animated: false };
	}
}
