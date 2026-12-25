import type { User } from "@supabase/supabase-js";
import { createClient } from "./server";

type Client = NonNullable<Awaited<ReturnType<typeof createClient>>>;

/** Who a request acts for: a signed-in account, or the local owner when this
 * server has no accounts. A shared server without a signed-in account gets the
 * refusal to return; it must never fall through to the local owner's data. */
export async function requestAccount(): Promise<{ client: Client; user: User } | { client: null; user: null } | Response> {
	const client = await createClient();
	if (!client) return { client: null, user: null };
	const { data: { user } } = await client.auth.getUser();
	return user ? { client, user } : Response.json({ error: "Sign in to continue." }, { status: 401 });
}
