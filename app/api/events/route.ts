/**
 * THE NOTIFICATION CHANNEL ROUTE (push-architecture slice 1, 2026-10-02):
 * one SSE connection per open window over the core event bus — the
 * endpoint every future consumer (chat view, sidebar, activity dock)
 * subscribes to as the polls retire. The response plumbing lives in the
 * server seam (events-stream.ts); the framework route stays a thin
 * wrapper (the import law; tests drive the seam directly).
 */
import { eventsResponse } from "@/src/server";
import { createClient } from "@/lib/supabase/server";
import { sessionAccess } from "@/lib/supabase/session-access";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
	const client = await createClient();
	if (!client) return eventsResponse();
	const { data: { user } } = await client.auth.getUser();
	if (!user) return Response.json({ error: "Sign in to continue." }, { status: 401 });
	return eventsResponse({ userId: user.id, ownsSession: async (chatId) => await sessionAccess(user.id, chatId) === "owned" });
}
