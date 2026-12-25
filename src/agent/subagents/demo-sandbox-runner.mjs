/**
 * Runs one demo check inside the throwaway sandbox (sandbox-browser.ts), next to
 * a copy of demo-page.ts: node runner.mjs job.json result.json
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { runDemoOnPage, screenshotDemoOnPage } from "./demo-page.ts";

const [, , jobFile, resultFile] = process.argv;
const job = JSON.parse(readFileSync(jobFile, "utf8"));
// These three switch off protections a learner's browser has, so a page could pass here and fail there.
const loose = ["--disable-web-security", "--allow-running-insecure-content", "--disable-site-isolation-trials"];
const executablePath = await chromium.executablePath();
// The bundled font has no arrows or play signs, which a learner's computer has.
mkdirSync("/tmp/fonts/dejavu", { recursive: true });
for (const face of ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"]) copyFileSync(`node_modules/dejavu-fonts-ttf/ttf/${face}`, `/tmp/fonts/dejavu/${face}`);
const browser = await puppeteer.launch({
	executablePath,
	args: chromium.args.filter((arg) => !loose.includes(arg)),
	headless: "shell",
});
try {
	const page = await browser.newPage();
	const result = job.kind === "run"
		? await runDemoOnPage(page, job.html, job.options)
		: (await screenshotDemoOnPage(page, job.html)).map((png) => png.toString("base64"));
	writeFileSync(resultFile, JSON.stringify(result));
} finally {
	await browser.close().catch(() => {});
}
process.exit(0);
