import { createClient, createAdminClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { purgeAccountSessions } from "@/src/server";

export const dynamic = "force-dynamic";

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

/** Notebook images live in file storage, which the database cascade doesn't
 * reach. False if any may be left. */
async function removeNotebookImages(admin: Admin, userId: string): Promise<boolean> {
	const bucket = admin.storage.from("notebook-assets");
	let previous = "";
	for (;;) {
		const { data, error } = await bucket.list(userId, { limit: 100 });
		if (error) return /bucket not found/i.test(error.message); // notebooks were never set up
		if (!data?.length) return true;
		if (data[0]!.name === previous) return false; // removal had no effect
		previous = data[0]!.name;
		if ((await bucket.remove(data.map((file) => `${userId}/${file.name}`))).error) return false;
	}
}

export async function DELETE() {
	const client = await createClient();
	if (!client) {
		return Response.json({ error: "Supabase client not configured" }, { status: 503 });
	}

	const {
		data: { user },
		error: userError,
	} = await client.auth.getUser();

	if (userError || !user) {
		return Response.json({ error: "Unauthorized" }, { status: 401 });
	}

	const admin = createAdminClient();
	if (!admin) {
		return Response.json({ error: "Admin client not configured" }, { status: 503 });
	}

	const { data: sessions } = await admin.from("chats").select("id").eq("user_id", user.id);
	if (!await removeNotebookImages(admin, user.id)) {
		return Response.json({ error: "Your notebook images could not be deleted, so your account was kept. Please try again." }, { status: 503 });
	}

	// Delete user from auth.users — database foreign key ON DELETE CASCADE
	// automatically wipes profiles, chats, chat_messages, chat_plans, chat_usage,
	// graph_nodes, graph_chains, graph_positions, etc.
	const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
	if (deleteError) {
		return Response.json({ error: deleteError.message }, { status: 500 });
	}

	purgeAccountSessions(user.id, (sessions ?? []).map((session: { id: string }) => session.id));

	// Sign out and clear session cookies
	try {
		await client.auth.signOut({ scope: "global" });
	} catch {
		// Ignore if auth session is already invalidated
	}

	const cookieStore = await cookies();
	for (const cookie of cookieStore.getAll()) {
		if (cookie.name.startsWith("sb-")) {
			try {
				cookieStore.delete(cookie.name);
			} catch {
				// Ignore cookie deletion errors in non-standard runtimes
			}
		}
	}

	return Response.json({ success: true });
}
