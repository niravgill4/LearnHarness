/** Entry for the script sandbox: no page, no network, only the proof. */
import { checkSim } from "./check.ts";
import { share } from "./model.ts";
declare const __beat: () => void;
declare const __requireTest: boolean;
let result: unknown;
(globalThis as any).sim = (raw: unknown) => { if (result) throw new Error("Call sim({...}) only once"); result = checkSim(raw, { beat: __beat, requireTest: __requireTest, budgetMs: 12_000 }); };
(globalThis as any).sim.shared = share;
(globalThis as any).__result = () => (result ? JSON.stringify(result) : "");
