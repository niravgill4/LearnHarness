import { studyPdfMarkers } from "@/src/server";
import { STUDY_PDF_ID } from "@/lib/study-pdf";
import { deleteStoredFile, listStoredFiles } from "@/lib/stored-files";
import { requestAccount } from "@/lib/supabase/request-account";
import { createAdminClient } from "@/lib/supabase/server";
import type { LhMessage } from "@/src/core";

export const dynamic = "force-dynamic";

function json(data: object, status = 200) {
	return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

type Client = Exclude<Awaited<ReturnType<typeof requestAccount>>, Response>["client"] & {};
type Named = { name: string; lesson: string | null };

/** Filenames aren't stored with the files, only in the messages that sent them.
 * Without them a file can still be deleted, so a failed read gives no names. */
async function names(client: Client, userId: string) {
	const found = new Map<string, Named>();
	const chats = new Map<string, string>();
	for (let offset = 0; ; offset += 500) {
		const { data, error } = await client.from("chat_messages")
			.select("chat_id, content:parts->content")
			.eq("user_id", userId).eq("role", "user").like("parts->>content", "%[Study PDF %")
			.order("id").range(offset, offset + 499);
		if (error) throw error;
		for (const row of data as unknown as { chat_id: string; content: LhMessage["content"] }[])
			for (const [id, name] of studyPdfMarkers([{ role: "user", content: row.content } as LhMessage])) {
				found.set(id, { name, lesson: null });
				chats.set(id, row.chat_id);
			}
		if (data.length < 500) break;
	}
	const ids = [...new Set(chats.values())];
	for (let start = 0; start < ids.length; start += 100) {
		const { data, error } = await client.from("chats").select("id, title")
			.eq("user_id", userId).in("id", ids.slice(start, start + 100));
		if (error) throw error;
		const titles = new Map((data as { id: string; title: string }[]).map(chat => [chat.id, chat.title]));
		for (const [id, chat] of chats) {
			const title = titles.get(chat);
			if (title) found.get(id)!.lesson = title;
		}
	}
	return found;
}

export async function GET() {
	const account = await requestAccount();
	if (account instanceof Response) return account;
	if (!account.client) return json({ available: false });
	const admin = createAdminClient();
	if (!admin) return json({ available: false });
	try {
		const [stored, named] = await Promise.all([
			listStoredFiles(admin, account.user.id),
			names(account.client, account.user.id).catch(() => null),
		]);
		return json({
			available: true,
			used: stored.used,
			limit: stored.limit,
			namesMissing: !named,
			files: stored.files.map(file => ({ ...file, name: named?.get(file.id)?.name ?? null, lesson: named?.get(file.id)?.lesson ?? null })),
		});
	} catch (error) {
		console.error("Stored file list unavailable", error instanceof Error ? error.name : "Unknown");
		return json({ error: "Your files could not be loaded. Try again." }, 503);
	}
}

export async function DELETE(request: Request) {
	const account = await requestAccount();
	if (account instanceof Response) return account;
	const admin = account.client && createAdminClient();
	if (!account.client || !admin) return json({ error: "File storage is unavailable." }, 503);
	const body = await request.json().catch(() => null);
	if (typeof body?.id !== "string" || !STUDY_PDF_ID.test(body.id)) return json({ error: "Invalid file." }, 400);
	try {
		const outcome = await deleteStoredFile(admin, account.user.id, body.id);
		if (outcome === "missing") return json({ error: "That file is already gone." }, 404);
		if (outcome === "busy")
			return json({ error: "These slides are still being prepared. Try again in a few minutes." }, 409);
		return json({ success: true });
	} catch (error) {
		console.error("Stored file deletion failed", error instanceof Error ? error.name : "Unknown");
		return json({ error: "That file could not be deleted. Try again." }, 503);
	}
}
