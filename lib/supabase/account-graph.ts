import { isDeepStrictEqual } from "node:util";
import { createAdminClient } from "./server";
import { restoreGraphFromCloud } from "./sync";
import { createAccountGraph, rebaseAccountGraph, type AccountGraphState } from "../../src/store/account-graph";

const MAX_SAVE_ATTEMPTS = 3;

export async function loadAccountGraph(userId: string) {
	const client = createAdminClient();
	if (!client) throw new Error("Cloud graph storage is not configured");
	async function readLatest() {
		const { data, error } = await client!.from("account_graph_state").select("revision,state").eq("user_id", userId).maybeSingle();
		if (error) throw new Error("Account graph storage is unavailable; apply the account graph migration", { cause: error });
		return data as { revision: number; state: AccountGraphState } | null;
	}

	const first = await readLatest();
	const initial = first?.state ?? await restoreGraphFromCloud(userId, client);
	if (!initial) throw new Error("The existing account graph could not be loaded");

	const graph = createAccountGraph(initial);
	let base = graph.snapshot();
	let revision = first?.revision ?? 0;
	let queued = Promise.resolve();
	let failure: Error | undefined;

	async function save() {
		if (failure) throw failure;
		if (!graph.isDirty()) return;
		const local = graph.snapshot();
		let candidate = local;
		let latest = base;
		for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
			if (isDeepStrictEqual(candidate, latest)) break;
			// An empty result is an ordinary race. Postgres only updates the
			// row if the revision still matches, even across function instances.
			const write = revision === 0
				? client!.from("account_graph_state").upsert({ user_id: userId, state: candidate }, { onConflict: "user_id", ignoreDuplicates: true })
				: client!.from("account_graph_state").update({ state: candidate, revision: revision + 1, updated_at: new Date().toISOString() })
					.eq("user_id", userId).eq("revision", revision);
			const { data, error } = await write.select("revision").maybeSingle();
			if (error) throw new Error("Account graph could not be saved", { cause: error });
			if (data) {
				revision = data.revision;
				break;
			}
			if (attempt + 1 === MAX_SAVE_ATTEMPTS) throw new Error("Account graph changed repeatedly while saving");
			const current = await readLatest();
			if (!current) throw new Error("Account graph was removed while saving");
			revision = current.revision;
			latest = createAccountGraph(current.state).snapshot();
			candidate = rebaseAccountGraph(base, local, latest);
		}
		const current = graph.snapshot();
		const pending = isDeepStrictEqual(local, current) ? candidate : rebaseAccountGraph(local, current, candidate);
		base = candidate;
		graph.replaceSnapshot(pending, !isDeepStrictEqual(candidate, pending));
	}

	return {
		...graph,
		flush() {
			const result = queued.then(save);
			queued = result.catch(cause => {
				failure = cause instanceof Error ? cause : new Error("Account graph could not be saved", { cause });
			});
			return result;
		},
	};
}
