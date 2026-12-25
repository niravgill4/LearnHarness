import { compactionInFlight, deleteChatSession, getChat, isTurnRunning, sessionCoverage, sessionCost, stores, emitForAccount, turnFailure, type ChatDeleteMode, pluginQuestionAvailabilityOf, reconcilePluginQuestionCompatibility, type QuestionTypeResolver, getPluginQuestionTypeResolver, getPluginHost, pluginProblemAvailabilityOf, type ProblemTypeResolver, userAuthStorage, type UserAuthContext } from "@/src/server";
import { pendingPluginQuestionOf, activeProblemOf } from "@/src/core";
import { requestAccount } from "@/lib/supabase/request-account";
import { restoreChatFromCloud } from "@/lib/supabase/sync";
import { restoreChatRecord } from "@/src/server";
import { loadAccountGraph } from "@/lib/supabase/account-graph";
import { profileSettings } from "@/lib/supabase/profile-settings";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const caller = await requestAccount();
	if (caller instanceof Response) return caller;
	const { client: supabase, user } = caller;
	let account: UserAuthContext | undefined;
	let cloudTurnInFlight = false;
	if (supabase) {
		const [chatResult, taskResult, profileResult, graph] = await Promise.all([
			supabase.from("chats").select("id").eq("id", id).eq("user_id", user.id).maybeSingle(),
			supabase.from("cloud_tasks").select("id").eq("chat_id", id).eq("user_id", user.id).eq("kind", "turn").in("status", ["queued", "running"]).limit(1).maybeSingle(),
			supabase.from("profiles").select("model_settings, theme_settings").eq("id", user.id).single(),
			loadAccountGraph(user.id),
		]);
		if (chatResult.error || taskResult.error || profileResult.error) return Response.json({ error: "Your session could not be loaded." }, { status: 503 });
		const chatRow = chatResult.data;
		if (!chatRow) return Response.json({ error: "Not found" }, { status: 404 });
		cloudTurnInFlight = Boolean(taskResult.data);
		account = { userId: user.id, keys: {}, settings: profileSettings(profileResult.data), graphStore: graph.store };

		// If local chat record is missing, hydrate from Supabase cloud
		if (!isTurnRunning(id)) {
			const cloudChat = await restoreChatFromCloud(id, user.id, supabase);
			// Never fall back to the cached copy: it may not be this account's.
			if (!cloudChat) return Response.json({ error: "Your session could not be loaded." }, { status: 503 });
			restoreChatRecord(cloudChat, true);
		}
	}
	const render = async () => {
	await reconcilePluginQuestionCompatibility(stores.chatStore, id);
	let chat = getChat(id);
	if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	let questionResolver: QuestionTypeResolver | undefined;
	if (pendingPluginQuestionOf(chat.messages)) {
		try { questionResolver = await getPluginQuestionTypeResolver(); } catch { /* unavailable fallback */ }
		// No awaited plugin startup may separate this read from the response projection.
		chat = getChat(id);
		if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	}
	let problemResolver: ProblemTypeResolver | undefined;
	if (activeProblemOf(chat.messages)?.pluginProblem) {
		try { problemResolver = (await getPluginHost()).resolveProblemType; } catch { /* unavailable fallback */ }
		chat = getChat(id);
		if (!chat) return Response.json({ error: "Not found" }, { status: 404 });
	}
	// turnInFlight lets a returning client re-attach to a running turn
	// (chat-handler write-ahead + registry — see src/server/turn-liveness.ts).
	// coverage (extraction-UX redesign, 2026-09-24): the chat view's ring
	// meter + sidebar block — THE coverage surface (the all-sessions GET
	// route died with the redesign; the Extract POST stays). getChat
	// already 404'd, so the block exists.
	// Wave D (owner-approved 2026-09-26): the record's messages are native
	// agent history, served VERBATIM — the client derives its view
	// (core/view.ts projectView). turnInFlight lets a returning client
	// re-attach to a running turn; coverage is the chat view's ring meter.
	// Snapshot bytes have a session-scoped endpoint; do not resend the whole image pool on every poll.
	const { imageSnapshots: _imageSnapshots, ...record } = chat;
	return Response.json({
		...record,
		messages: chat.messages,
		pluginQuestionAvailability: pluginQuestionAvailabilityOf(chat, questionResolver),
		pluginProblemAvailability: pluginProblemAvailabilityOf(chat, problemResolver),
		pricing: sessionCost(chat),
		turnInFlight: cloudTurnInFlight || isTurnRunning(id),
		// Also reaches idle views that missed the failing turn's stream.
		turnError: turnFailure(id),
		compacting: compactionInFlight(id),
		coverage: sessionCoverage(id),
	});
	};
	return account ? userAuthStorage.run(account, render) : render();
}

/**
 * Rename (2026-09-17): the header's click-to-edit title commits here.
 * Validation is a single rule — a non-empty string after trim (the store's
 * "Untitled session" floor is never reached from this route). updatedAt is
 * deliberately NOT bumped: a rename must not reorder the sidebar (same
 * rule as the settings PUT).
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	if (!getChat(id)) return Response.json({ error: "Not found" }, { status: 404 });
	const body = (await req.json().catch(() => null)) as { title?: unknown } | null;
	if (typeof body?.title !== "string" || body.title.trim() === "") {
		return Response.json({ error: "title must be a non-empty string" }, { status: 400 });
	}
	const title = body.title.trim();
	const account = await requestAccount();
	if (account instanceof Response) return account;
	const { client: supabase, user } = account;
	const record = emitForAccount(user?.id, () => stores.chatStore.renameChat(id, title));

	if (supabase) {
		await supabase.from("chats").update({ title, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id);
	}

	return Response.json({ title: record.title });
}

/**
 * DELETE /api/chats/[id]?mode=preserve-graph|delete-nodes — session deletion
 * (wave 6, owner rulings 2026-09-22/23). The mode is REQUIRED and explicit:
 * no default, because the two differ in destructiveness —
 *
 *   preserve-graph  the session record, its jobs, and its extraction
 *                   bookkeeping (coverage/checkpoint rows) die; the graph
 *                   keeps every contribution the session merged.
 *   delete-nodes    "this session never happened": every ledger trace of
 *                   the session goes too — provenance, link lines,
 *                   events, mappings — and orphaned nodes die entirely
 *                   (shared nodes survive automatically, their other
 *                   sessions' content intact).
 *
 * Gates are the server orchestration's (server/chats.ts deleteChatSession):
 * 409 while a turn or background job is running, 503 while the session's
 * extraction is winding down after its abort — both retryable. The
 * response carries what was removed plus the new graphRevision (the
 * version stamp the UI polls to refetch clusters/layout).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const mode = new URL(req.url).searchParams.get("mode");
	if (mode !== "preserve-graph" && mode !== "delete-nodes") {
		return Response.json(
			{
				error: 'mode is required and must be "preserve-graph" or "delete-nodes"',
				code: "bad_mode",
			},
			{ status: 400 },
		);
	}
	const account = await requestAccount();
	if (account instanceof Response) return account;
	const { client: supabase, user } = account;
	const outcome = await emitForAccount(user?.id, () => deleteChatSession(id, mode as ChatDeleteMode));
	if (!outcome.ok) {
		return Response.json(
			{
				error: outcome.error,
				code: outcome.code,
				...("jobIds" in outcome ? { jobIds: outcome.jobIds } : {}),
		},
			{ status: outcome.status },
		);
	}

	if (supabase) {
		await supabase.from("chats").delete().eq("id", id).eq("user_id", user.id);
	}
	return Response.json({
		ok: true,
		mode: outcome.mode,
		stats: outcome.stats,
		jobsRemoved: outcome.jobsRemoved,
		graphRevision: outcome.graphRevision,
	});
}

