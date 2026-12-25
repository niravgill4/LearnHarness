/**
 * Browser-only mode (`npm run dev` / `npm start`) has no desktop secret, so
 * the API is guarded by where it listens, a Host check against DNS rebinding,
 * and a cross-site check on writes. None of this is user authentication.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy.ts";
import { browserAPIRefusal, browserHostAllowed, browserOnlyMode } from "../src/server/desktop-access.ts";

const secret = "a".repeat(64);

async function withEnv<T>(values: Record<string, string | undefined>, run: () => T | Promise<T>): Promise<T> {
	const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		return await run();
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

const browserEnv = { LH_DESKTOP_SERVER: undefined, LH_DESKTOP_API_SECRET: undefined, LH_ALLOWED_HOSTS: undefined };

function request(url: string, init: { method?: string; headers?: Record<string, string> } = {}) {
	return new Request(url, init);
}

describe("browser-only Host check", () => {
	it("accepts localhost names and IP literals on any port", () => {
		for (const host of ["localhost:3000", "LOCALHOST", "app.localhost:3000", "127.0.0.1:3000", "[::1]:3000", "192.168.1.20:3000", "10.0.0.5"]) {
			assert.equal(browserHostAllowed(host, {}), true, host);
		}
	});

	it("rejects other names, the shape a DNS-rebinding page arrives with", () => {
		for (const host of ["rebind.attacker.example:3000", "mymac.local:3000", "localhost.attacker.example", "127.0.0.1.nip.io:3000", "", null]) {
			assert.equal(browserHostAllowed(host, {}), false, String(host));
		}
	});

	it("rejects public tunnel names until they are listed", () => {
		for (const host of ["demo.trycloudflare.com", "demo.loca.lt", "demo.ngrok-free.app", "demo.ngrok.io"]) {
			assert.equal(browserHostAllowed(host, {}), false, host);
			assert.equal(browserHostAllowed(host, { LH_ALLOWED_HOSTS: host }), true, host);
		}
	});

	it("gives the dev server the listed names without any wildcard", async () => {
		await withEnv({ ...browserEnv, LH_ALLOWED_HOSTS: "*, *.ngrok.io, **.example.com, Mymac.local" }, async () => {
			const { default: config } = await import("../next.config");
			assert.deepEqual(config.allowedDevOrigins, ["mymac.local"]);
		});
	});

	it("LH_ALLOWED_HOSTS adds exact names, case-insensitive, port ignored, no wildcards", () => {
		const env = { LH_ALLOWED_HOSTS: " mymac.local, Proxy.Example.com ," };
		assert.equal(browserHostAllowed("mymac.local:3000", env), true);
		assert.equal(browserHostAllowed("proxy.example.com", env), true);
		assert.equal(browserHostAllowed("sub.proxy.example.com", env), false);
		assert.equal(browserHostAllowed("other.example.com", env), false);
	});

	it("accepts only this project's Vercel hostnames in a Vercel runtime", () => {
		const names = {
			VERCEL_URL: "preview-example.vercel.app",
			VERCEL_BRANCH_URL: "branch-example.vercel.app",
			VERCEL_PROJECT_PRODUCTION_URL: "example.vercel.app",
		};
		const env = { VERCEL: "1", ...names };
		for (const name of Object.values(names)) assert.equal(browserHostAllowed(name, env), true);
		assert.equal(browserHostAllowed("unrelated.vercel.app", env), false);
		assert.equal(browserHostAllowed(names.VERCEL_URL, names), false);
	});
});

describe("browser-only cross-site check", () => {
	const api = "http://localhost:3000/api/chats";

	it("refuses every request with a disallowed Host, reads included", () => {
		const refusal = browserAPIRefusal(request("http://rebind.attacker.example:3000/api/settings"), {});
		assert.match(refusal ?? "", /LH_ALLOWED_HOSTS/);
	});

	it("ignores forwarded headers, which page script can set", () => {
		const page = "http://rebind.attacker.example:3000";
		for (const forwarded of [
			{ "x-forwarded-host": "localhost:3000" },
			{ "x-forwarded-host": "localhost/../../..", "x-forwarded-proto": `${page}/x` },
		] as Record<string, string>[]) for (const method of ["GET", "POST"]) {
			const headers = { host: "rebind.attacker.example:3000", origin: page, "sec-fetch-site": "same-origin", ...forwarded };
			assert.match(browserAPIRefusal(request(api, { method, headers }), {}) ?? "", /LH_ALLOWED_HOSTS/, `${method} ${JSON.stringify(forwarded)}`);
		}
		const evil = { origin: "https://evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" };
		assert.match(browserAPIRefusal(request(api, { method: "POST", headers: evil }), {}) ?? "", /Cross-site/);
	});

	it("allows same-origin writes through a listed HTTPS tunnel", () => {
		const headers = { host: "demo.trycloudflare.com", origin: "https://demo.trycloudflare.com", "sec-fetch-site": "same-origin" };
		assert.equal(browserAPIRefusal(request("https://localhost:3000/api/chats", { method: "POST", headers }), { LH_ALLOWED_HOSTS: "demo.trycloudflare.com" }), undefined);
	});

	it("leaves reads alone, since a cross-site page cannot read the response", () => {
		for (const method of ["GET", "HEAD", "OPTIONS"]) {
			assert.equal(browserAPIRefusal(request(api, { method, headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" } }), {}), undefined, method);
		}
	});

	it("refuses writes another site or an opaque origin sends", () => {
		for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
			for (const headers of [
				{ origin: "https://evil.example", "sec-fetch-site": "cross-site" },
				{ "sec-fetch-site": "cross-site" },
				{ "sec-fetch-site": "same-site" },
				{ origin: "https://evil.example" },
				{ origin: "null" },
				{ origin: "http://localhost:3001" },
			] as Record<string, string>[]) {
				assert.match(browserAPIRefusal(request(api, { method, headers }), {}) ?? "", /Cross-site/, `${method} ${JSON.stringify(headers)}`);
			}
		}
	});

	it("allows same-origin browser writes and header-less clients such as curl", () => {
		assert.equal(browserAPIRefusal(request(api, { method: "POST", headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } }), {}), undefined);
		assert.equal(browserAPIRefusal(request(api, { method: "POST", headers: { origin: "http://localhost:3000" } }), {}), undefined);
		assert.equal(browserAPIRefusal(request(api, { method: "POST" }), {}), undefined);
	});
});

describe("proxy", () => {
	it("applies the browser checks only when there is no desktop secret", () => {
		assert.equal(browserOnlyMode({}), true);
		assert.equal(browserOnlyMode({ LH_DESKTOP_SERVER: "1" }), false);
		assert.equal(browserOnlyMode({ LH_DESKTOP_API_SECRET: secret }), false);
	});

	it("blocks cross-site writes and rebinding hosts in browser-only mode", async () => {
		await withEnv(browserEnv, async () => {
			const csrf = await proxy(new NextRequest("http://localhost:3000/api/chats", { method: "POST", headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" } }));
			assert.equal(csrf.status, 403);
			assert.equal((await proxy(new NextRequest("http://rebind.attacker.example:3000/api/settings"))).status, 403);
			const ok = await proxy(new NextRequest("http://localhost:3000/api/chats", { method: "POST", headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" } }));
			assert.equal(ok.headers.get("x-middleware-next"), "1");
		});
	});

	it("keeps the desktop path unchanged: the secret decides, not Host or Origin", async () => {
		await withEnv({ LH_DESKTOP_SERVER: "1", LH_DESKTOP_API_SECRET: secret, LH_ALLOWED_HOSTS: undefined }, async () => {
			const viaGateway = await proxy(new NextRequest("http://mymac.local:4747/api/chats", { method: "POST", headers: { "x-learnharness-desktop": secret } }));
			assert.equal(viaGateway.headers.get("x-middleware-next"), "1");
			assert.equal((await proxy(new NextRequest("http://127.0.0.1:3000/api/chats", { method: "POST" }))).status, 403);
		});
	});
});

describe("package scripts", () => {
	it("serve on loopback unless the developer passes a later -H", () => {
		const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: { dev: string; start: string; "desktop:dev": string } };
		assert.match(scripts.dev, /^npm run plugins:build-core && npm run plugins:build-authoring && next dev -H localhost\b/);
		assert.match(scripts.start, /^next start -H localhost\b/);
		assert.match(scripts["desktop:dev"], /"npm run dev"/);
	});
});
