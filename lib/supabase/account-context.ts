import { userAuthStorage } from "@/src/server";
import { readProfileKeys } from "./profile-keys";
import { createClient } from "./server";

/** Run a handler with the signed-in account's own keys. Local mode runs it as is. */
export async function withAccountKeys(handle: () => Response | Promise<Response>): Promise<Response> {
	const client = await createClient();
	if (!client) return handle();
	const { data: { user } } = await client.auth.getUser();
	if (!user) return Response.json({ error: "Sign in to continue." }, { status: 401 });
	const { data, error } = await client.from("profiles").select("encrypted_keys").eq("id", user.id).single();
	if (error || !data) return Response.json({ error: "Your profile could not be loaded." }, { status: 503 });
	let keys: Record<string, string>;
	try { keys = readProfileKeys(data.encrypted_keys); }
	catch { return Response.json({ error: "Your saved keys could not be read." }, { status: 503 }); }
	return userAuthStorage.run({ userId: user.id, keys }, async () => handle());
}
