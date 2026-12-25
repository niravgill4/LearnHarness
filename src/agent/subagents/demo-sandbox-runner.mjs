/**
 * Runs one demo check inside the throwaway sandbox (sandbox-browser.ts), next to
 * a copy of demo-page.ts: node runner.mjs job.json result.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { runDemoOnPage, screenshotDemoOnPage } from "./demo-page.ts";

const [, , jobFile, resultFile] = process.argv;
const job = JSON.parse(readFileSync(jobFile, "utf8"));
// These three switch off protections a learner's browser has, so a page could pass here and fail there.
const loose = ["--disable-web-security", "--allow-running-insecure-content", "--disable-site-isolation-trials"];
const browser = await puppeteer.launch({
	executablePath: await chromium.executablePath(),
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
