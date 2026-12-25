import { userAuthStorage } from "@/src/server";
import { readProfileKeys } from "./profile-keys";
import { profileSettings } from "./profile-settings";
import { requestAccount } from "./request-account";

/** Run a handler with the signed-in account's own keys and settings. Local mode runs it as is. */
export async function withAccountKeys(handle: () => Response | Promise<Response>): Promise<Response> {
	const account = await requestAccount();
	if (account instanceof Response) return account;
	const { client, user } = account;
	if (!client) return handle();
	const { data, error } = await client.from("profiles").select("encrypted_keys, model_settings, theme_settings").eq("id", user.id).single();
	if (error || !data) return Response.json({ error: "Your profile could not be loaded." }, { status: 503 });
	let keys: Record<string, string>;
	try { keys = readProfileKeys(data.encrypted_keys); }
	catch { return Response.json({ error: "Your saved keys could not be read." }, { status: 503 }); }
	return userAuthStorage.run({ userId: user.id, keys, settings: profileSettings(data) }, async () => handle());
}
