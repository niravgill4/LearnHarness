/**
 * Driving a demo page in a browser: load it isolated, operate its controls,
 * report what broke and take pictures.
 *
 * This file runs in two places: in the server (headless.ts) and, on the hosted
 * site, as is by plain Node inside a throwaway sandbox (sandbox-browser.ts).
 * So it must stay free of value imports and of TypeScript that Node can't
 * strip (enums, namespaces, parameter properties).
 */

export interface DemoRunResult {
	/** console.error / console messages of type "error". */
	consoleErrors: string[];
	/** Uncaught exceptions (window.onerror / unhandled rejections). */
	pageErrors: string[];
	/** Network requests that failed (CDN scripts that didn't load, …). */
	failedRequests: string[];
	/** Value of the optional probe expression, when requested and successful. */
	probeResult?: unknown;
	/** Things a learner would notice that don't stop the demo from working. */
	warnings?: string[];
	/** True when nothing above recorded anything, warnings aside. */
	ok: boolean;
}

export interface RunDemoOptions {
	/** How long to let the page settle (animations, async CDN loads) — default 2s. */
	settleMs?: number;
	/** Optional JS expression evaluated in the page after settling; its value
	 * is returned to the builder so it can assert on internal state. */
	probe?: string;
	/** Operate every control after the page settles and look for an empty page. */
	exercise?: boolean;
}

// ─── Isolated page loading ───────────────────────────────────────────────────
// Demo HTML is model output, so it is untrusted.
// They load in memory on about:blank, which gives the document an opaque
// origin like the learner's sandboxed iframe. A file:// document could read
// any local file. As a second layer, requests for any other scheme (file:
// included) are aborted while the page is loaded.

const ISOLATED_PAGE_SCHEMES = new Set(["http:", "https:", "data:", "blob:", "about:"]);

/** Request filter for isolated pages (pure; exported for tests). */
export function isIsolatedPageRequestAllowed(url: string): boolean {
	try {
		return ISOLATED_PAGE_SCHEMES.has(new URL(url).protocol);
	} catch {
		return false;
	}
}

type IsolatedPage = Pick<
	import("puppeteer-core").Page,
	"url" | "goto" | "setContent" | "setRequestInterception" | "on" | "off"
>;

export class IsolatedPageCleanupError extends Error {}

/** Load untrusted markup in memory with the request filter on. Cleanup first
 * retires the document under that same guard, then disables interception.
 * If retirement fails, leave the guard installed and discard the helper. */
export async function loadIsolatedPage(page: IsolatedPage, html: string): Promise<() => Promise<void>> {
	const onRequest = (request: import("puppeteer-core").HTTPRequest) => {
		// A demo is one document. It never needs to go to another page, and its
		// controls are operated automatically, so links and redirects lead nowhere.
		const leaves = request.isNavigationRequest?.() === true && /^https?:/i.test(request.url());
		const decision = !leaves && isIsolatedPageRequestAllowed(request.url()) ? request.continue() : request.abort("accessdenied");
		void decision.catch(() => {});
	};
	let retirement: Promise<void> | undefined;
	const cleanup = () => retirement ??= (async () => {
		try {
			await page.goto("about:blank", { timeout: 5_000 });
			await page.setRequestInterception(false);
			page.off("request", onRequest);
		} catch (error) {
			throw new IsolatedPageCleanupError("Could not retire the untrusted browser document", { cause: error });
		}
	})();
	try {
		page.on("request", onRequest);
		await page.setRequestInterception(true);
		// setContent retains the current origin; reset under the guard first.
		if (page.url() !== "about:blank") await page.goto("about:blank", { timeout: 5_000 });
		await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
		return cleanup;
	} catch (err) {
		await cleanup();
		throw err;
	}
}

// ─── Demo execution ──────────────────────────────────────────────────────────

/** Runs in the page: moves every control the way a learner would. Values are
 * put back afterwards, so a probe that follows starts from the same page. */
const EXERCISE_PAGE = `(async () => {
	const wait = (ms) => new Promise((done) => setTimeout(done, ms));
	const fire = (e) => { e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); };
	const warnings = [];
	const visible = (e) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2; };
	const empty = !document.body || (!document.body.innerText.trim() && ![...document.querySelectorAll("canvas,svg,img,video,input,button")].some(visible));
	for (const e of [...document.querySelectorAll("input[type=range],input[type=number]")].slice(0, 12)) {
		const before = e.value;
		for (const v of [e.min, e.max]) if (v !== "") { e.value = v; fire(e); await wait(30); }
		e.value = before; fire(e);
	}
	for (const e of [...document.querySelectorAll("select")].slice(0, 6)) {
		const before = e.selectedIndex;
		for (let i = 0; i < Math.min(8, e.options.length); i++) { e.selectedIndex = i; fire(e); await wait(30); }
		e.selectedIndex = before; fire(e);
	}
	for (const e of [...document.querySelectorAll("input[type=checkbox]")].slice(0, 8)) { e.click(); await wait(30); e.click(); }
	for (const e of [...document.querySelectorAll("button")].slice(0, 12)) if (!e.disabled && visible(e)) { e.click(); await wait(40); }
	const wide = document.documentElement.scrollWidth - innerWidth;
	if (wide > 2) warnings.push("The page is " + wide + "px wider than its frame.");
	const bare = [...document.querySelectorAll("input,select")].filter((e) => visible(e) && !e.labels?.length && !e.getAttribute("aria-label") && !e.getAttribute("aria-labelledby")).length;
	if (bare) warnings.push(bare + " control(s) have no label.");
	const ghosts = [...document.querySelectorAll("body *")].filter((e) => {
		const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(""); if (!own || !visible(e) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
		const css = getComputedStyle(e); return css.color === css.backgroundColor && css.backgroundImage === "none";
	});
	if (ghosts.length) warnings.push("These can't be seen, because the words have the same color as their own background: " + ghosts.slice(0, 5).map((e) => JSON.stringify(e.textContent.trim().slice(0, 20))).join(", ") + ".");
	return { empty, warnings };
})()`;

/** Production execution on an owned page; the packaged gate uses this same
 * function with its explicitly scratch-profiled helper target. */
export async function runDemoOnPage(page: import("puppeteer-core").Page, html: string, opts: RunDemoOptions = {}): Promise<DemoRunResult> {
	const settleMs = opts.settleMs ?? 2000;
	const consoleErrors: string[] = [];
	const pageErrors: string[] = [];
	const failedRequests: string[] = [];
	const warnings: string[] = [];
	let probeResult: unknown;
	let probed = false;

	const onConsole = (msg: import("puppeteer-core").ConsoleMessage) => {
		if (msg.type() === "error") consoleErrors.push(msg.text());
	};
	const onError = (err: unknown) => pageErrors.push(err instanceof Error ? err.message : String(err));
	const onFailed = (req: import("puppeteer-core").HTTPRequest) => failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? "failed"})`);
	page.on("console", onConsole);
	page.on("pageerror", onError);
	page.on("requestfailed", onFailed);
	try {
		let cleanup: (() => Promise<void>) | undefined;
		try {
			cleanup = await loadIsolatedPage(page, html);
			await new Promise((resolve) => setTimeout(resolve, settleMs));
			if (opts.exercise) {
				const seen = await page.evaluate(EXERCISE_PAGE) as { empty: boolean; warnings: string[] };
				if (seen.empty) pageErrors.push("The page is empty: nothing visible was drawn.");
				warnings.push(...seen.warnings);
			}
			if (opts.probe) {
				try {
					probeResult = await page.evaluate(opts.probe);
				} catch (err) {
					pageErrors.push(`probe failed: ${err instanceof Error ? err.message : String(err)}`);
				}
				probed = true;
			}
		} catch (err) {
			if (err instanceof IsolatedPageCleanupError) throw err;
			pageErrors.push(err instanceof Error ? err.message : String(err));
		} finally {
			await cleanup?.();
		}
	} finally {
		page.off("console", onConsole);
		page.off("pageerror", onError);
		page.off("requestfailed", onFailed);
	}

	return {
		consoleErrors,
		pageErrors,
		failedRequests,
		...(probed ? { probeResult } : {}),
		...(warnings.length ? { warnings } : {}),
		ok: consoleErrors.length === 0 && pageErrors.length === 0 && failedRequests.length === 0,
	};
}

// ─── Demo pictures ───────────────────────────────────────────────────────────

/** About the width of a demo card in a lesson on a laptop. */
const PICTURE_WIDTH = 760;
/** Longer pages are cut here: a taller picture is shrunk until nothing in it can be read. */
const PICTURE_MAX_HEIGHT = 1600;
const PICTURE_TIMEOUT_MS = 15_000;

/** Runs in the page: what a learner does before watching. Sliders move off
 * their starting place, a question before watching gets an answer, and whatever
 * starts the motion is pressed. */
const TRY_DEMO = `(async () => {
	const wait = (ms) => new Promise((done) => setTimeout(done, ms));
	const usable = (e) => !e.disabled && e.getBoundingClientRect().width > 2 && e.checkVisibility({ visibilityProperty: true });
	for (const e of [...document.querySelectorAll("input[type=range]")].slice(0, 6)) {
		const min = Number(e.min || 0), max = Number(e.max || 100);
		e.value = String(min + (max - min) * 0.75);
		e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true }));
	}
	const buttons = () => [...document.querySelectorAll("button")].filter((e) => usable(e) && !/reset|restart|clear|again/i.test(e.textContent || e.getAttribute("aria-label") || ""));
	const first = buttons()[0];
	if (first) { first.click(); await wait(200); }
	const start = buttons().find((e) => e !== first && /play|start|run|launch|release|drop|fire|go\\b/i.test(e.textContent || e.getAttribute("aria-label") || ""));
	if (start) start.click();
})()`;

/** The pictures as Chrome wrote them; headless.ts makes them safe for model providers. */
export async function screenshotDemoOnPage(page: import("puppeteer-core").Page, html: string): Promise<Buffer[]> {
	const settle = () => new Promise((resolve) => setTimeout(resolve, 1200));
	/** A page that loops forever must not hold the one browser page. */
	const inTime = async <T>(work: Promise<T>): Promise<T> => {
		let timer: NodeJS.Timeout | undefined;
		const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("taking the picture timed out")), PICTURE_TIMEOUT_MS); });
		try { return await Promise.race([work, late]); }
		finally { clearTimeout(timer); }
	};
	const capture = async (): Promise<Buffer> => {
		const tall = await inTime(page.evaluate("Math.ceil(document.documentElement.scrollHeight)")) as number;
		const clip = { x: 0, y: 0, width: PICTURE_WIDTH, height: Math.min(Math.max(tall, 200), PICTURE_MAX_HEIGHT) };
		return Buffer.from(await inTime(page.screenshot({ type: "png", captureBeyondViewport: true, clip })));
	};
	// The viewport has to be set before the page loads: drawings size themselves once.
	await page.setViewport({ width: PICTURE_WIDTH, height: 800 });
	try {
		const cleanup = await loadIsolatedPage(page, html);
		try {
			await settle();
			const opened = await capture();
			await inTime(page.evaluate(TRY_DEMO));
			await settle();
			return [opened, await capture()];
		} finally {
			await cleanup();
		}
	} finally {
		// The helper's one page is reused by the next job.
		await inTime(page.setViewport(null)).catch(() => {});
	}
}
