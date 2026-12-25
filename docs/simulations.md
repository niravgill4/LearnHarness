# Simulations

Lesson demos are built by the `demoBuilder` role, using whichever model the learner connected. That model writes a
short script, one `sim({...})` call. The engine in `src/sim-kit` supplies the rest.

| Part | Where |
|---|---|
| Reading the script, state, fixed time steps | `src/sim-kit/model.ts` |
| Shapes (2D and 3D), recorded in view units | `src/sim-kit/shapes.ts` |
| Page: canvas, controls, graphs, time slider, guided steps, themes | `src/sim-kit/page.ts` |
| The proof | `src/sim-kit/check.ts`, run in QuickJS by `src/agent/subagents/sim-check.ts` |
| What models are told, with two examples | `src/agent/subagents/sim-guide.ts` |
| Finding a script in a messy reply | `src/agent/subagents/demo-draft.ts` |
| The document in the learner's frame | `src/core/demo-document.ts` |

After changing `src/sim-kit`, run `node scripts/build-sim-kit.mjs`. A test fails when the two generated files are stale.

**The proof.** Every control goes to both ends of its range, the run is played, the drawing must be visible and change,
values must be finite, and the script's own worked examples must come out right. Sessions that use the Interactive
Simulations method require at least one worked example.

**Any model.** The builder first offers tools (`write_sim`, `edit_demo`, and with a browser also `write_demo`,
`run_demo`). If the endpoint rejects tools, or the model answers in text or repeats a mistake, the builder asks for the
script as plain text, with the previous script and its problems in a fresh short prompt. The last version that passed is
delivered. A demo that never passed is never shown.

**Safety.** The frame stays `sandbox="allow-scripts"`. Simulation documents also carry a policy that blocks all network
access. Only the script is saved with the lesson, so saved simulations pick up later engine improvements. Keep `sim({...})`
backward compatible: saved scripts depend on it.
