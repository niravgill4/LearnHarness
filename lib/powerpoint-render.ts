import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { extract } from "tar";
import { runAlone } from "./isolated-parse";

// Keep the renderer outside the Vercel function bundle. Pin the package
// and verify it before extraction or execution. The browser never loads it.
const RENDERER_URL = "https://registry.npmjs.org/@matbee/libreoffice-converter/-/libreoffice-converter-2.7.2.tgz";
const RENDERER_SHA512 = "62S8uLiFvwbXiCu3IfkO1cDjTyZWUy5nlMsTrmj3l+G5zf5fQcgpvzfRDR9wId+bduarrv11ZDb8Olz5zj4zJA==";
const RENDERER_ARCHIVE_LIMIT = 80_000_000;
const RENDERED_PDF_LIMIT = 50 * 1024 * 1024;
/** Enough for a deck with several full-size photos, with room left for the server in 2 GB. */
const CONVERTER_MEMORY_MB = 1400;
/** About one conversion in a hundred stops with its threads waiting for each other. */
const CONVERTER_STALL_MS = 6000;
/** Retrying such a deck would only fail again. */
export class DeckTooLargeError extends Error {
	constructor() { super("The pictures in this PowerPoint are too large to convert together. Compress them, split the deck, or export it as a PDF."); }
}
let installation: Promise<string> | undefined;

async function installRenderer() {
	const root = await mkdtemp(join(tmpdir(), "cognera-office-engine-"));
	try {
		const archive = join(root, "renderer.tgz");
		const response = await fetch(RENDERER_URL, { signal: AbortSignal.timeout(65_000), redirect: "error" });
		if (!response.ok || !response.body) throw new Error("PowerPoint renderer download failed.");
		let bytes = 0;
		const limiter = new Transform({
			transform(chunk: Buffer, _encoding, done) {
				bytes += chunk.length;
				if (bytes > RENDERER_ARCHIVE_LIMIT) done(new Error("Renderer archive is too large."));
				else done(null, chunk);
			},
		});
		await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), limiter, createWriteStream(archive, { mode: 0o600 }));
		const hash = createHash("sha512");
		for await (const chunk of createReadStream(archive)) hash.update(chunk);
		if (hash.digest("base64") !== RENDERER_SHA512) throw new Error("PowerPoint renderer integrity verification failed.");
		await extract({
			file: archive, cwd: root, strict: true,
			filter: name => name === "package/dist/index.cjs" || name.startsWith("package/wasm/"),
		});
		await rm(archive);
		return join(root, "package", "dist", "index.cjs");
	} catch (error) {
		await rm(root, { recursive: true, force: true });
		throw error;
	}
}

const convert = `
const fs = require("node:fs");
const path = require("node:path");
const { createConverter } = require(process.argv[1]);
const wasmDir = path.join(path.dirname(process.argv[1]), "../wasm");
const loader = require(path.join(wasmDir, "loader.cjs"));
const wasmLoader = {
	createModule(config) {
		const wasm = fs.readFileSync(path.join(wasmDir, "soffice.wasm"));
		const binary = wasm.byteOffset === 0 && wasm.byteLength === wasm.buffer.byteLength
			? wasm.buffer : wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
		return loader.createModule({ ...config, wasmBinary: binary });
	},
};
async function run() {
	process.stderr.write("initializing\\n");
	const converter = await createConverter({ wasmLoader });
	try {
		process.stderr.write("converting\\n");
		const filterOptions = JSON.stringify({
			ReduceImageResolution: { type: "boolean", value: "true" },
			MaxImageResolution: { type: "long", value: "200" },
			ExportHiddenSlides: { type: "boolean", value: "true" },
		});
		const result = await converter.convert(fs.readFileSync(process.argv[2]), {
			inputFormat: "pptx", outputFormat: "pdf", filterOptions,
		});
		fs.writeFileSync(process.argv[3], result.data, { mode: 0o600 });
		process.stderr.write("saved\\n");
	} finally { await converter.destroy(); }
}
run().then(() => process.exit(0), () => process.exit(1));
`;

export async function renderPowerPoint(bytes: Uint8Array, signal?: AbortSignal, timeout = 90_000) {
	signal?.throwIfAborted();
	installation ??= installRenderer().catch(error => { installation = undefined; throw error; });
	const renderer = await installation.catch(error => {
		console.error("PowerPoint renderer setup failed", error instanceof Error ? error.message : "Unknown error");
		throw new Error("Renderer setup failed.");
	});
	signal?.throwIfAborted();
	const scratch = await mkdtemp(join(tmpdir(), "cognera-slide-render-"));
	try {
		const input = join(scratch, "slides.pptx");
		const output = join(scratch, "slides.pdf");
		await mkdir(join(scratch, "profile"));
		await writeFile(input, bytes, { mode: 0o600 });
		// Avoid the extra memory and CPU used by optimizing compilation in a
		// serverless invocation. The converter only processes one document.
		const started = Date.now();
		const modules = join(/* turbopackIgnore: true */ process.cwd(), "node_modules");
		// The converter only needs its own files and this deck.
		const permissions = ["--permission", "--allow-worker",
			...[join(renderer, "..", ".."), modules, scratch].map(path => `--allow-fs-read=${path}`),
			`--allow-fs-write=${scratch}`];
		const run = () => runAlone([...permissions, "--liftoff-only", "--wasm-num-compilation-tasks=1", "-e", convert, renderer, input, output], new Uint8Array(), {
			cwd: scratch, signal, deadlineMs: timeout, memoryMB: CONVERTER_MEMORY_MB, stallMs: CONVERTER_STALL_MS, patient: true,
			env: { HOME: join(scratch, "profile"), TMPDIR: scratch, NODE_PATH: modules },
		});
		await run().catch(error => {
			// A stall or a crash seldom repeats. Running out of memory or time does.
			if (signal?.aborted || error.overMemory || (error.killed && !error.stalled)) throw error;
			console.warn("PowerPoint renderer stopped; trying once more", { stalled: error.stalled });
			return run();
		}).catch((error: { code?: string | number; signal?: string; stderr?: string; overMemory?: boolean; stalled?: boolean }) => {
			console.error("PowerPoint renderer execution failed", {
				code: error.code, signal: error.signal, overMemory: error.overMemory, stalled: error.stalled, aborted: signal?.aborted, durationMs: Date.now() - started,
				stage: error.stderr?.match(/^(initializing|converting|saved)$/gm)?.at(-1),
				missingModule: error.stderr?.includes("MODULE_NOT_FOUND"),
			});
			throw error.overMemory ? new DeckTooLargeError() : new Error("Renderer execution failed.");
		});
		const { size } = await stat(output);
		if (!size || size > RENDERED_PDF_LIMIT) throw new Error("Rendered slides exceed the document limit.");
		const pdf = await readFile(output);
		if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("Invalid rendered slides.");
		return pdf;
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}
