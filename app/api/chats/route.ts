import { chainsForSelection, formatChainLine } from "@/src/core";
import { newGraphContextMessage, type GraphContextPick } from "@/src/core";
import { compactionInFlight, createChat, emitForAccount, isTurnRunning, listChats, readSettingsRecord, stores, titleFromPrompt } from "@/src/server";
import type { ChatListItem } from "@/src/core";
import { createClient } from "@/lib/supabase/server";
import { requestAccount } from "@/lib/supabase/request-account";
import { parseTeachingSetup } from "@/src/core";
import { readReadingPace } from "@/lib/supabase/reading-pace";

/** The session picker's list: record-derived summaries (phase, pending
 *  question) + live liveness — a running turn marks the session busy
 *  (contracts.ts ChatListItem; the store can't see liveness, the route is
 *  the merge point). */
export async function GET() {
	const account = await requestAccount();
	if (account instanceof Response) return account;
	if (account.client) {
		const { data, error } = await account.client
			.from("chats")
			.select("id, title, kind, created_at, updated_at")
			.eq("user_id", account.user.id)
			.order("updated_at", { ascending: false });
		// The server's own list holds every account's sessions, so never fall back to it.
		if (error || !data) return Response.json({ error: "Your sessions could not be loaded." }, { status: 503 });
		const chats: ChatListItem[] = data.map((c) => ({
			id: c.id,
			title: c.title,
			kind: c.kind === "practice" ? "practice" : "teach",
			createdAt: c.created_at,
			updatedAt: c.updated_at,
			messageCount: 0,
			phase: "teach",
			pendingQuestion: false,
			pendingProblem: false,
			busy: isTurnRunning(c.id),
			compacting: compactionInFlight(c.id),
		}));
		return Response.json({ chats });
	}

	const chats: ChatListItem[] = listChats().map((c) => ({
		...c,
		busy: isTurnRunning(c.id),
		compacting: compactionInFlight(c.id),
	}));
	return Response.json({ chats });
}

export async function POST(req: Request) {
	const raw=await req.json().catch(()=>null);
	if(!raw||typeof raw!=='object'||Array.isArray(raw))return Response.json({error:'Invalid session request'},{status:400});
	const body = raw as { title?: unknown; kind?: unknown; graphContext?: unknown; teachingSetup?: unknown };
	let teachingSetup=body.teachingSetup===undefined?undefined:parseTeachingSetup(body.teachingSetup);
	if(teachingSetup===null||(body.kind==='practice'&&teachingSetup))return Response.json({error:'Invalid teaching setup'}, {status:400});
	const supabase = await createClient();
	let accountId: string | undefined;
	if (supabase) {
		const { data: { user } } = await supabase.auth.getUser();
		if (!user) return Response.json({ error: "Sign in to start a session." }, { status: 401 });
		accountId = user.id;
		if (teachingSetup) {
			try {
				const pace = await readReadingPace(supabase, user.id);
				const { readingPace: _clientPace, ...setup } = teachingSetup;
				teachingSetup = { ...setup, ...(pace ? { readingPace: pace } : {}) };
			} catch { return Response.json({ error: "Your learning preferences could not be loaded. Please try again." }, { status: 503 }); }
		}
	}
	const title = typeof body.title === "string" ? body.title : "";
	// Practice sessions (owner, 2026-10-04): kind "practice" marks the
	// record — the practice agent + its tools from turn 1, no extraction.
	const kind = body.kind === "practice" ? ("practice" as const) : undefined;
	const chat = emitForAccount(accountId, () => createChat(titleFromPrompt(title || "Untitled session"), kind));

	if (supabase) {
		const { data: { user } } = await supabase.auth.getUser();
		if (user) {
			await supabase.from("chats").insert({
				id: chat.id,
				user_id: user.id,
				title: chat.title,
				kind: chat.kind ?? "teach",
				created_at: chat.createdAt,
				updated_at: chat.updatedAt,
			});
		}
	}
	// PER-SESSION MODELS (owner, 2026-09-28): a session owns its model +
	// thinking level from birth — stamped verbatim from the STRONG slot,
	// the new-session default. From here the strong slot never reaches
	// this session again: in-session picks write the session's own record
	// (PUT /api/chats/:id/settings). No strong slot configured (fresh BYOK
	// boot) → no stamp; the turn gate's 503 models_not_configured envelope
	// refuses honestly until the setup flow fills the slot.
	const strong = readSettingsRecord()?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chat.id, {
			model: { provider: strong.model.provider, id: strong.model.id },
			thinkingLevel: strong.thinkingLevel,
		});
	}
	if(teachingSetup)stores.chatStore.saveSettings(chat.id,{...stores.chatStore.getChat(chat.id)?.settings,teachingSetup});
	if(supabase&&teachingSetup){const {data:{user}}=await supabase.auth.getUser();if(user)await supabase.from('chats').update({record:stores.chatStore.getChat(chat.id)}).eq('id',chat.id).eq('user_id',user.id);}
	// The session's map context (owner, 2026-10-04): the picked
	// propositions ride the CREATION — message[0] is a graph-context
	// marker (a separate custom message BEFORE the learner's first user
	// message), carrying the picks plus the reasoning chains among them.
	// The picks carry their own name/statement (what the learner saw at
	// pick time); the chains derive from the CURRENT graph snapshot.
	const rawPicks = (body.graphContext as { propositions?: unknown } | undefined)?.propositions;
	const picks: GraphContextPick[] = Array.isArray(rawPicks)
		? rawPicks
				.filter(
						(p): p is GraphContextPick =>
							typeof p === "object" &&
							p !== null &&
							typeof (p as GraphContextPick).id === "string" &&
							typeof (p as GraphContextPick).name === "string" &&
							typeof (p as GraphContextPick).statement === "string",
					)
					.slice(0, 64)
			: [];
	if (picks.length > 0) {
		const byId = new Map(stores.graphStore.readNodes().map((n) => [n.id, n]));
		const pickedNodes = picks.map((p) => byId.get(p.id)).filter((n) => n !== undefined);
		const chainLines = chainsForSelection(pickedNodes, stores.graphStore.readChains()).map((c) =>
			formatChainLine(c, Object.fromEntries(byId)),
		);
		stores.chatStore.saveMessages(chat.id, [newGraphContextMessage(picks, chainLines)]);
	}
	// Persist the complete initialized record after model/setup/context writes.
	// The filesystem is only a runtime cache on cloud deployments.
	if (supabase) {
		const { data: { user } } = await supabase.auth.getUser();
		if (!user) return Response.json({ error: "Sign in to continue." }, { status: 401 });
		const record = stores.chatStore.getChat(chat.id);
		const { error } = await supabase.from("chats").update({ record }).eq("id", chat.id).eq("user_id", user.id);
		if (error) return Response.json({ error: "Your session could not be saved. Please try again." }, { status: 503 });
	}
	return Response.json({ id: chat.id, title: chat.title });
}
