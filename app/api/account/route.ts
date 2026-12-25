import { createClient, createAdminClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { POWERPOINT_BUCKET } from "@/lib/office-attachment";
import { STUDY_PDF_BUCKET } from "@/lib/study-pdf";

export const dynamic = "force-dynamic";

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

	// Notebook uploads are stored separately from the cascading database rows.
	// This bucket stores files directly under the authenticated user's ID.
	const batchSize = 100;
	for (const bucket of [POWERPOINT_BUCKET, "notebook-assets", STUDY_PDF_BUCKET]) {
	const assets = admin.storage.from(bucket);
	for (;;) {
		const { data: files, error: listError } = await assets.list(user.id, { limit: batchSize });
		if (listError) {
			console.error("Account deletion could not list notebook assets", listError);
			return Response.json({ error: "Could not remove your uploads. Please retry." }, { status: 503 });
		}
		if (!files.length) break;
		const { data: removed, error: removeError } = await assets.remove(files.map(file => `${user.id}/${file.name}`));
		if (removeError || !removed?.length) {
			console.error("Account deletion could not remove notebook assets", removeError);
			return Response.json({ error: "Could not remove all your uploads. Please retry." }, { status: 503 });
		}
	}
	}

	// Delete user from auth.users — database foreign key ON DELETE CASCADE
	// automatically wipes profiles, chats, chat_messages, chat_plans, chat_usage,
	// graph_nodes, graph_chains, graph_positions, etc.
	const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
	if (deleteError) {
		return Response.json({ error: deleteError.message }, { status: 500 });
	}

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
