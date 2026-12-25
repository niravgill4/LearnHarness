import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { EnvHttpProxyAgent, fetch as proxyFetch } from "undici";

const dispatcher = new EnvHttpProxyAgent();
const request = (url: string, init: Parameters<typeof proxyFetch>[1] = {}) =>
	proxyFetch(url, { ...init, dispatcher, signal: AbortSignal.timeout(20_000) });
const { PRODUCTION_APP_URL: app, NEXT_PUBLIC_SUPABASE_URL: url,
	NEXT_PUBLIC_SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: secret } = process.env;
assert.ok(app && url && anon && secret);
const options = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: request as unknown as typeof fetch } };
const admin = createClient(url, secret, options);
const browser = createClient(url, anon, options);
const email = `account-deletion-${randomUUID()}@example.com`;
const password = randomUUID();
let cleanupId: string | undefined;
const bucket = admin.storage.from("notebook-assets");
try {
	const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
	assert.ifError(created.error);
	const id = created.data.user!.id;
	cleanupId = id;
	const signedIn = await browser.auth.signInWithPassword({ email, password });
	assert.ifError(signedIn.error);
	const asset = `${id}/${randomUUID()}`;
	const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
	assert.ifError((await browser.storage.from("notebook-assets").upload(asset, png, { contentType: "image/png" })).error);
	const token = Buffer.from(JSON.stringify(signedIn.data.session)).toString("base64url");
	const cookie = `sb-${new URL(url).hostname.split(".")[0]}-auth-token=base64-${token}`;
	if (process.env.VERIFY_ACCOUNT_UI === "1") {
		const { default: puppeteer } = await import("puppeteer-core");
		const chrome = await puppeteer.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox"] });
		try {
			const page = await chrome.newPage();
			const [name, value] = cookie.split("=") as [string, string];
			await chrome.defaultBrowserContext().setCookie({ name, value, domain: new URL(app).hostname, path: "/", secure: true });
			await page.goto(`${app}/chat/new`);
			await page.keyboard.down("Control");
			await page.keyboard.press(",");
			await page.keyboard.up("Control");
			await page.locator('button::-p-text(Profile & account)').click();
			await page.locator('button::-p-text(Delete account)').click();
			await page.waitForSelector('[aria-label="Delete account"] h2', { visible: true });
			await page.locator('[aria-label="Delete account"] button::-p-text(Cancel)').click();
			await page.waitForSelector('[aria-label="Delete account"]', { hidden: true });
			await page.locator('button::-p-text(Delete account)').click();
			const [response] = await Promise.all([
				page.waitForResponse(result => result.url() === `${app}/api/account` && result.request().method() === "DELETE"),
				page.locator('[aria-label="Delete account"] button::-p-text(Permanently delete account)').click(),
			]);
			assert.equal(response.status(), 200);
			await page.waitForFunction(() => location.pathname === "/login");
		} finally {
			await chrome.close();
		}
	} else {
		const response = await request(`${app}/api/account`, { method: "DELETE", headers: { cookie, origin: new URL(app).origin } });
		const body = await response.json() as { success?: boolean; error?: string };
		assert.equal(response.status, 200, body.error);
		assert.equal(body.success, true);
	}
	const remaining = await bucket.list(id);
	assert.ifError(remaining.error);
	assert.deepEqual(remaining.data, []);
	assert.ok((await admin.auth.admin.getUserById(id)).error);
	const profile = await admin.from("profiles").select("id").eq("id", id).maybeSingle();
	assert.ifError(profile.error);
	assert.equal(profile.data, null);
	cleanupId = undefined;
	console.log("PASS: account, profile, and uploaded notebook image removed");
} finally {
	if (cleanupId) {
		const files = await bucket.list(cleanupId);
		if (files.data?.length) await bucket.remove(files.data.map(file => `${cleanupId}/${file.name}`));
		await admin.auth.admin.deleteUser(cleanupId);
	}
	await dispatcher.close();
}
