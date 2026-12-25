import { createPluginDocumentRoute, pluginTransport } from "@/src/server";
import { CLOUD_UNAVAILABLE, cloudMode } from "@/src/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// This route skips Proxy body cloning, so refuse it in cloud mode here.
const handlers = createPluginDocumentRoute(pluginTransport);
async function authorized(request: Request, context: { params: Promise<{ id: string }> }) {
	if (cloudMode()) return Response.json({ error: CLOUD_UNAVAILABLE }, { status: 403, headers: { "Cache-Control": "no-store" } });
	const method = request.method.toUpperCase();
	if (method === "POST") return handlers.POST(request, context);
	if (method === "OPTIONS") return handlers.OPTIONS(request);
	return handlers.GET(request);
}
export const POST = authorized;
export const OPTIONS = authorized;
export const GET = authorized;
export const HEAD = authorized;
export const PUT = authorized;
export const PATCH = authorized;
export const DELETE = authorized;
