import type { SimReport } from "../../sim-kit/check.ts";
import { SIM_KIT_CHECK } from "./sim-kit-check.generated.ts";

/**
 * Runs an AI-written simulation script in QuickJS: a separate JavaScript
 * engine compiled to WebAssembly, with no file, network or process access.
 * It needs no browser, so hosted servers can prove a simulation too.
 */
const MEMORY_BYTES = 128 * 1024 * 1024;
const ONE_CALL_MS = 3_000;
const TOTAL_MS = 20_000;

type Quick = Awaited<ReturnType<typeof import("quickjs-emscripten-core")["newQuickJSWASMModuleFromVariant"]>>;
let loading: Promise<Quick> | undefined;
async function engine(): Promise<Quick> {
	loading ??= (async () => {
		const { newQuickJSWASMModuleFromVariant } = await import("quickjs-emscripten-core");
		const imported: any = await import("@jitl/quickjs-singlefile-cjs-release-sync");
		return newQuickJSWASMModuleFromVariant(imported.default?.default ?? imported.default ?? imported);
	})();
	try { return await loading; } catch (error) { loading = undefined; throw error; }
}

const failed = (problem: string): SimReport => ({ ok: false, problems: [problem], notes: [], tests: { passed: 0, total: 0 }, controls: [], readouts: [], animated: false });

export async function checkSimCode(code: string, options: { requireTest?: boolean } = {}): Promise<SimReport> {
	const runtime = (await engine()).newRuntime();
	const started = Date.now();
	/** Small models fix the right thing far more often when they see the line itself. */
	const quote = (line: string) => ` (line ${line}: ${(code.split("\n")[Number(line) - 1] ?? "").trim().slice(0, 120)})`;
	let beat = started;
	let stuck = false;
	runtime.setMemoryLimit(MEMORY_BYTES);
	runtime.setMaxStackSize(1024 * 1024);
	runtime.setInterruptHandler(() => (stuck = stuck || Date.now() - beat > ONE_CALL_MS || Date.now() - started > TOTAL_MS));
	const vm = runtime.newContext();
	try {
		const beatFn = vm.newFunction("__beat", () => { beat = Date.now(); });
		vm.setProp(vm.global, "__beat", beatFn);
		beatFn.dispose();
		vm.setProp(vm.global, "__requireTest", options.requireTest ? vm.true : vm.false);
		vm.unwrapResult(vm.evalCode(SIM_KIT_CHECK, "engine.js")).dispose();
		beat = Date.now();
		const run = vm.evalCode(code, "simulation.js");
		if (run.error) {
			const error = vm.dump(run.error) as { name?: string; message?: string; stack?: string };
			run.error.dispose();
			if (stuck) return failed("The script never finishes: a loop does not end, or one frame does far too much work.");
			const line = /simulation\.js:(\d+)/.exec(String(error?.stack ?? ""))?.[1];
			return failed(`${error?.name ?? "Error"}: ${error?.message ?? String(error)}${line ? quote(line) : ""}`);
		}
		run.value.dispose();
		const result = vm.unwrapResult(vm.evalCode("__result()"));
		const text = vm.getString(result);
		result.dispose();
		if (stuck) return failed("The simulation is too slow, or one of its loops does not end.");
		if (text) { const report = JSON.parse(text) as SimReport; report.problems = report.problems.map((p) => p.replace(/@@(\d+)@@/g, (_, n: string) => quote(n))); return report; }
		return failed("The script never called sim({...}).");
	} finally {
		try { vm.dispose(); runtime.dispose(); } catch { /* an interrupted run may leave handles behind; the engine is replaced */ loading = undefined; }
	}
}
