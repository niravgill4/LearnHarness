import { practiceResultsOfChat, type ChatRecord, type PracticeResult } from "@/src/core";
import { stores } from "@/src/server";
import { requestAccount } from "@/lib/supabase/request-account";

export const dynamic = "force-dynamic";

// Sessions are large, so hosted reads stay well under the database's row cap.
const PAGE = 100;

/** Practice results for the Knowledge map: idea targets, mark, date and
 * session. Problems, solutions and verdicts stay on the server. */
export async function GET() {
	const account = await requestAccount();
	if (account instanceof Response) return account;
	const results: PracticeResult[] = [];
	if (!account.client) {
		for (const summary of stores.chatStore.listChats()) {
			const record = summary.kind === "practice" ? stores.chatStore.getChat(summary.id) : null;
			if (record) results.push(...practiceResultsOfChat(record));
		}
	} else {
		for (let from = 0; ; from += PAGE) {
			const { data, error } = await account.client
				.from("chats")
				.select("id, title, messages:record->messages")
				.eq("user_id", account.user.id)
				.eq("kind", "practice")
				.order("id")
				.range(from, from + PAGE - 1);
			// The server's own sessions belong to every account, so never fall back to them.
			if (error || !data) return Response.json({ error: "Your practice results could not be loaded." }, { status: 503 });
			for (const chat of data) {
				results.push(...practiceResultsOfChat({ id: chat.id, title: chat.title, kind: "practice", messages: chat.messages as unknown as ChatRecord["messages"] }));
			}
			if (data.length < PAGE) break;
		}
	}
	return Response.json({ results }, { headers: { "Cache-Control": "no-store" } });
}
