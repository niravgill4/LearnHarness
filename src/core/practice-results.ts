/**
 * Practice results for the Knowledge map, derived from saved practice sessions
 * each time they are read. They are session evidence: nothing here is written
 * to the graph, and deleting a session removes its results.
 *
 * Pure and browser-safe: the route reads results out of sessions, the map
 * groups them by the ideas it is showing.
 */
import { resolveTargetId } from "./chains.ts";
import type { GraphNode } from "./contracts/graph.ts";
import { PRACTICE_CONCLUDE_TOOL, problemInputForConclude, type LhMessage } from "./native-messages.ts";
import { stripModelValueDebris } from "./value-debris.ts";

export type PracticeMark = "solved" | "hints" | "missed";

export interface PracticeResult {
	/** The problem's idea targets, as the model wrote them. */
	targets: string[];
	mark: PracticeMark;
	/** When the problem was concluded, in epoch milliseconds. */
	at: number;
	chatId: string;
	chatTitle: string;
}

/** The fields of a saved session that results come from. */
export interface PracticeChat {
	id: string;
	title: string;
	kind?: string;
	messages: readonly LhMessage[];
}

/** Stored arguments are as the model emitted them, before the tool repaired
 * encoded values, so both fields are cleaned again here. */
function markOf(args: { outcome?: unknown; missClass?: unknown }): PracticeMark | null {
	const clean = (value: unknown) => typeof value === "string" ? stripModelValueDebris(value) : "";
	switch (clean(args.outcome)) {
		case "solved": return "solved";
		case "solvedWithHints": return "hints";
		case "surrendered": return "missed";
		// Ending a problem only counts against the learner after a mistake.
		case "movedOn": return ["", "null"].includes(clean(args.missClass)) ? null : "missed";
		default: return null;
	}
}

function targetsOf(value: unknown): string[] {
	let list = value;
	if (typeof list === "string") {
		try { list = JSON.parse(list); } catch { return []; }
	}
	return Array.isArray(list) ? list.filter((t): t is string => typeof t === "string" && t !== "") : [];
}

/** Every counted result in one session, in the order they happened. */
export function practiceResultsOfChat(chat: PracticeChat): PracticeResult[] {
	if (chat.kind !== "practice") return [];
	// One damaged record must not hide the results of every other session.
	try {
		const clean = new Set<string>();
		for (const message of chat.messages) if (message.role === "toolResult" && !message.isError) clean.add(message.toolCallId);
		const results: PracticeResult[] = [];
		for (const message of chat.messages) {
			if (message.role !== "assistant") continue;
			for (const block of message.content) {
				if (block.type !== "toolCall" || block.name !== PRACTICE_CONCLUDE_TOOL || !clean.has(block.id)) continue;
				const mark = markOf(block.arguments);
				if (!mark) continue;
				const targets = targetsOf(problemInputForConclude(chat.messages, block.id)?.target);
				if (targets.length) results.push({ targets, mark, at: message.timestamp, chatId: chat.id, chatTitle: chat.title });
			}
		}
		return results;
	} catch {
		return [];
	}
}

/** Results for each idea on the map, newest first. Targets that match no
 * idea, such as one removed since, are ignored. */
export function practiceResultsByIdea(
	results: readonly PracticeResult[],
	ideas: ReadonlyArray<Pick<GraphNode, "id" | "name">>,
): Map<string, PracticeResult[]> {
	const byIdea = new Map<string, PracticeResult[]>();
	for (const result of [...results].sort((a, b) => b.at - a.at)) {
		const ids = new Set(result.targets.map((target) => resolveTargetId(target, ideas)));
		for (const id of ids) {
			if (id === null) continue;
			const list = byIdea.get(id);
			if (list) list.push(result);
			else byIdea.set(id, [result]);
		}
	}
	return byIdea;
}
