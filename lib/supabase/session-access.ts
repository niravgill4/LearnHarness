import { createAdminClient } from "./server";

export type SessionAccess = "owned" | "missing" | "error";

/** Whether this account is the only owner of a session ID. The chats table
 * allows one ID under several accounts, but the runtime cache is keyed by ID
 * alone, so an ID held by more than one account is treated as missing. Only
 * the service client can see that. */
export async function sessionAccess(
	userId: string, chatId: string,
	client: Pick<NonNullable<ReturnType<typeof createAdminClient>>, "from"> | null = createAdminClient(),
): Promise<SessionAccess> {
	if (!client) return "error";
	const { data, error } = await client.from("chats").select("user_id").eq("id", chatId).limit(2);
	if (error || !data) return "error";
	return data.length === 1 && data[0]!.user_id === userId ? "owned" : "missing";
}
