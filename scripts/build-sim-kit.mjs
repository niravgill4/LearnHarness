/** Bundles src/sim-kit into the two strings the app injects. `--check` only compares. */
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
async function bundle(entry) {
	const { outputFiles } = await build({ absWorkingDir: root, entryPoints: [`src/sim-kit/${entry}.ts`], bundle: true, minify: true, format: "iife", target: "es2022", charset: "ascii", legalComments: "none", write: false });
	// A literal closing tag would end the injected script element early.
	return outputFiles[0].text.trim().replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}
const files = { "src/core/sim-kit-page.generated.ts": ["SIM_KIT_PAGE", "page"], "src/agent/subagents/sim-kit-check.generated.ts": ["SIM_KIT_CHECK", "sandbox"] };
let stale = false;
for (const [file, [name, entry]] of Object.entries(files)) {
	const text = `// Generated from src/sim-kit by scripts/build-sim-kit.mjs. Do not edit.\nexport const ${name} = ${JSON.stringify(await bundle(entry))};\n`;
	if (process.argv.includes("--check")) { let now = ""; try { now = readFileSync(root + file, "utf8"); } catch { /* missing */ } if (now !== text) { stale = true; console.error(`${file} is out of date: run node scripts/build-sim-kit.mjs`); } }
	else { writeFileSync(root + file, text); console.log(`${file} ${(text.length / 1024).toFixed(0)} KB`); }
}
process.exit(stale ? 1 : 0);
