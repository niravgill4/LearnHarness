import { NextResponse, type NextRequest } from "next/server";
import { apiRequestRefusal } from "./src/server/desktop-access.ts";
import { updateSession } from "./lib/supabase/middleware";
import { cloudMode } from "./src/core/cloud-mode.ts";
import { CLOUD_UNAVAILABLE, cloudRouteAccess } from "./src/core/cloud-routes.ts";

/** Protects API methods, including SSE and spending/settings routes. The one
 * streamed document route enforces the identical all-method request policy
 * inside its handler, avoiding Next's silently truncated Proxy body clone.
 * No public callback or worker bypass: legitimate self-HTTP still needs the capability. */
export async function proxy(request: NextRequest) {
	const isApi = request.nextUrl.pathname === "/api" || request.nextUrl.pathname.startsWith("/api/");
	const refusal = isApi ? apiRequestRefusal(request) : undefined;
	if (refusal) {
		return NextResponse.json(
			{ error: refusal },
			{ status: 403, headers: { "Cache-Control": "no-store" } },
		);
	}
	const accountsConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
	if (isApi && request.method !== "OPTIONS" && cloudMode()) {
		const access = cloudRouteAccess(request.method, request.nextUrl.pathname);
		if (!access || access === "unavailable") {
			return NextResponse.json({ error: CLOUD_UNAVAILABLE }, { status: 403, headers: { "Cache-Control": "no-store" } });
		}
		// A shared deployment without account settings can't tell callers apart.
		if (access === "account" && !accountsConfigured) {
			return NextResponse.json({ error: "Accounts are not set up on this server." }, { status: 503, headers: { "Cache-Control": "no-store" } });
		}
	}
	if (accountsConfigured) {
		return updateSession(request);
	}
	return NextResponse.next();
}

export const config = {
	// Keep /api itself covered; exempt only the exact streamed endpoint, not
	// the documents subtree or other plugin routes. Must remain static literals.
	matcher: ["/api", "/api/((?!plugins/[^/]+/documents/markdown/?$).*)", "/((?!api|_next|fonts|landscapes/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff|woff2)$).*)"],
};
