/** Uploaded and downloaded documents are parsed in a child process with its own
 * memory cap and deadline. */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PdfConversion, pdfExtract, pdfInfo, pdfSearch, preparePdfAttachment, searchStudyPdf } from "../src/agent/subagents/pdf-ops.ts";
import type { readOfficeAttachment } from "./office-text.ts";

const HEAP_MB = 512;
/** The heap flag does not count image, stream or canvas buffers; this does. */
const MEMORY_MB = 600;
const DEADLINE_MS = 20_000;
/** For jobs that read every page of a long document. */
const WHOLE_DOCUMENT_DEADLINE_MS = 60_000;
/** One at a time, so parsers never add up past the server's memory. */
const MAX_RUNNING = 1;
const MAX_WAITING = 8;
let running = 0;
const waiting: (() => void)[] = [];

async function takeTurn() {
	if (running < MAX_RUNNING) running++;
	else if (waiting.length < MAX_WAITING) await new Promise<void>(resolve => waiting.push(resolve));
	else throw new Error("Document reading is busy. Try attaching again.");
	// A finished parse hands its turn to the next one in line.
	return () => { const next = waiting.shift(); if (next) next(); else running--; };
}

/** Runs one Node child and returns its output. It gets none of the server's
 * settings, and is killed at the deadline, on abort, or once its real memory
 * passes the cap (read from /proc, so on Linux, where the hosted site runs). */
export function runCapped(args: string[], input: Uint8Array, options: { deadlineMs: number; memoryMB: number; signal?: AbortSignal }): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const child = execFile(process.execPath, args, {
			timeout: options.deadlineMs, killSignal: "SIGKILL", signal: options.signal, maxBuffer: 24 * 1024 * 1024,
			env: {
				NODE_ENV: "production", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
				...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
			},
		}, (error, stdout) => {
			clearInterval(watch);
			if (error) reject(error);
			else resolve(stdout);
		});
		const watch = setInterval(() => {
			try {
				const kilobytes = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1];
				if (Number(kilobytes) > options.memoryMB * 1024) child.kill("SIGKILL");
			} catch { /* no /proc here, or the child has just exited */ }
		}, 50);
		// The child may be killed before it has read everything.
		child.stdin?.on("error", () => {});
		child.stdin?.end(input);
	});
}

async function parse<T>(job: object, bytes: Uint8Array, signal?: AbortSignal, deadlineMs = DEADLINE_MS): Promise<T> {
	signal?.throwIfAborted();
	const done = await takeTurn();
	try {
		signal?.throwIfAborted();
		const worker = join(/* turbopackIgnore: true */ process.cwd(), "lib", "document-worker.mjs");
		const output = await runCapped([`--max-old-space-size=${HEAP_MB}`, worker, JSON.stringify(job)], bytes,
			{ deadlineMs, memoryMB: MEMORY_MB, signal }).catch(() => {
			signal?.throwIfAborted();
			throw new Error("This document is too complex to read. Split it into smaller files.");
		});
		const reply = JSON.parse(output) as { ok: true; result: T } | { ok: false; message: string };
		if (!reply.ok) throw new Error(reply.message);
		return reply.result;
	} finally { done(); }
}

export function parseOffice(bytes: Uint8Array, name: string, signal?: AbortSignal, includePictures = true) {
	return parse<Awaited<ReturnType<typeof readOfficeAttachment>>>({ kind: "office", name, includePictures }, bytes, signal);
}

export function preparePdf(bytes: Uint8Array, range: { first: number; last: number } | null, signal?: AbortSignal, render = true) {
	return parse<Awaited<ReturnType<typeof preparePdfAttachment>>>({ kind: "pdf", range, render }, bytes, signal);
}

export function searchPdf(bytes: Uint8Array, query: string, signal?: AbortSignal) {
	return parse<Awaited<ReturnType<typeof searchStudyPdf>>>({ kind: "pdf-search", query }, bytes, signal);
}

/** pdf-ops' convertPdf, run in the child. */
export function convertPdf(bytes: Uint8Array, maxPages: number, options?: { signal?: AbortSignal }) {
	return parse<PdfConversion>({ kind: "pdf-markdown", maxPages }, bytes, options?.signal, WHOLE_DOCUMENT_DEADLINE_MS);
}

/** pdf-ops' reading of a PDF already on disk; the child opens the file itself. */
function parseFile<T>(job: { op: "probe" | "info" | "extract" | "search"; path: string; pages?: string; query?: string }) {
	return parse<T>({ kind: "pdf-file", ...job }, new Uint8Array(), undefined, WHOLE_DOCUMENT_DEADLINE_MS);
}
export const probePdfFile = (path: string) => parseFile<null>({ op: "probe", path });
export const pdfFileInfo = (path: string) => parseFile<Awaited<ReturnType<typeof pdfInfo>>>({ op: "info", path });
export const extractPdfFile = (path: string, pages: string) =>
	parseFile<Awaited<ReturnType<typeof pdfExtract>>>({ op: "extract", path, pages });
/** Literal text search; the hits only. */
export const searchPdfFile = (path: string, query: string) =>
	parseFile<Awaited<ReturnType<typeof pdfSearch>>["hits"]>({ op: "search", path, query });
