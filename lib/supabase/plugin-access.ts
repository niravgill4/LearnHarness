import type { createClient } from "./server";

type Client = NonNullable<Awaited<ReturnType<typeof createClient>>>;

/** Plugins read a session store that accounts share, so any session named in
 * a plugin call must belong to the caller. Returns the refusal, if any. */
export async function pluginCallRefusal(client: Client, body: unknown): Promise<Response | undefined> {
	const { data: { user } } = await client.auth.getUser();
	if (!user) return Response.json({ error: "Sign in to continue." }, { status: 401 });
	const input = (body as { input?: unknown } | null)?.input;
	const sessionId = input && typeof input === "object" ? (input as { sessionId?: unknown }).sessionId : undefined;
	if (sessionId === undefined) return undefined;
	if (typeof sessionId !== "string") return Response.json({ error: "Invalid session ID." }, { status: 400 });
	const { data, error } = await client.from("chats").select("id").eq("id", sessionId).eq("user_id", user.id).maybeSingle();
	if (error) return Response.json({ error: "Could not verify session access." }, { status: 503 });
	return data ? undefined : Response.json({ error: "Not found" }, { status: 404 });
}
