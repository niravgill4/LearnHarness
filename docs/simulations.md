# Simulations

Lesson demos are built by the `demoBuilder` role, using whichever model the learner connected. That model writes either
a short script, one `sim({...})` call for which the engine in `src/sim-kit` supplies the rest, or a free HTML page.

| Part | Where |
|---|---|
| Reading the script, state, fixed time steps | `src/sim-kit/model.ts` |
| Shapes (2D and 3D), recorded in view units | `src/sim-kit/shapes.ts` |
| Camera, places for words, readability | `src/sim-kit/layout.ts` |
| Page: canvas, controls, graphs, time slider, guided steps, themes | `src/sim-kit/page.ts` |
| The proof | `src/sim-kit/check.ts`, run in QuickJS by `src/agent/subagents/sim-check.ts`, in a child process (`proveSim` in `lib/isolated-parse.ts`) |
| What models are told, with three examples | `src/agent/subagents/sim-guide.ts` |
| Finding a script in a messy reply | `src/agent/subagents/demo-draft.ts` |
| The document in the learner's frame | `src/core/demo-document.ts` |

After changing `src/sim-kit`, run `node scripts/build-sim-kit.mjs`. A test fails when the two generated files are stale.

**The proof.** Every control goes to both ends of its range, the run is played, the drawing must be visible and change,
values must be finite, and the script's own worked examples must come out right. Every script needs at least one.

**Clear drawings.** Models put too many words in a picture, and used to choose where. Now the engine does:

- A `label` names a shape. The layout finds a free place beside it, off the other words and the drawing, and keeps it
  there while things move. Sentences (`c.note`, or any long `c.text`) appear under the picture as page text.
- The camera uses the author's range. It steps back only for things that would leave the picture, at most 2.5 times.
  Waves, roads and rays may run out of it. A small drawing in a large range is enlarged.
- A question before watching (`ask`), a second picture (`pictures`), a tone (`sound`) and controls that only sometimes
  apply (`when`) have their own fields, so authors don't have to build them out of text and buttons.
- The proof lays out every frame it looks at for a 600 px and a 350 px picture. It refuses words on top of each other
  or under the drawing, more than 14 labels, more than 4 sentences at once, and things too small to recognize.

**Which way first.** `writesGoodPages` in `demo-builder.ts` decides. Current large Claude, GPT and Gemini models start
with a free page when a browser can test it, as they did before the engine existed. Everything else starts with the
engine: other models, and every model on a server without a browser. Only Claude and small open models (Qwen 2.5 3B and
7B, Gemma 3 4B) have been tried. Claude's free pages all worked; the small models' pages were broken. In a
comparison of eight shuffled pairs (Sonnet and Haiku, four topics), Claude's free pages were clearer than its engine pages in
seven, mainly because the drawing was larger and each view showed only its own controls and numbers. A free page from a
model that is not on the list must prove a value with a probe.

**Any model.** The builder first offers tools (`write_sim`, `edit_demo`, and with a browser also `write_demo`,
`run_demo`). If the endpoint rejects tools, or the model answers in text or repeats a mistake, the builder asks for the
script as plain text, with the previous script and its problems in a fresh short prompt. When the same mistake comes back,
numbers aside, the script is taken away and another approach is asked for. The last version that passed is
delivered. A demo that never passed is never shown.

**The look.** The checks can't judge a picture. So a model that accepts images is shown its demo as the learner first
sees it, and again after the sliders were moved and it was started (`screenshotDemo` in `headless.ts`, 760 px wide). It
may fix what looks wrong, and it sees a fix once more (`lookAndFix` in `demo-builder.ts`). A fix counts only if it
passes the same checks, and any failure here leaves the demo that already passed. There is no look without a browser or
for a model that takes no images. In desktop builds the browser helper paints offscreen, because a hidden window never
produces a screenshot. In trials with Claude (Sonnet and Haiku) it fixed all three faults planted in a test page
(swapped axis words, a white dot on white, two labels on top of each other). On the seven real demos it looked at, it
changed four in small ways and left three alone, and added 11 to 56 seconds. No other provider has been tried.

**The hosted site.** A Vercel function has no browser, and these pages are written by a model, so they are not opened
next to the server's secrets. Each demo build gets its own Vercel Sandbox (`sandbox-browser.ts`), which installs a
pinned Chromium from the package registry, then loses all network access, checks the pages and is deleted.
`demo-page.ts` is the same page code the desktop runs, copied into the sandbox as is. If the sandbox can't be had, for
example because the plan's monthly allowance is used up, the build goes on without a browser, on the engine route. A
build has 250 s there, so a look is skipped or cut short when little is left.

**Safety.** The frame stays `sandbox="allow-scripts"`. Simulation documents also carry a policy that blocks all network
access. Only the script is saved with the lesson, so saved simulations pick up later engine improvements. Keep `sim({...})`
backward compatible: saved scripts depend on it.
