import test from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import { concludedByDismissalPair, type LhMessage } from "../src/core/native-messages.ts";
import { preparePluginProblemType } from "../src/core/plugin-problems.ts";
import { practiceResultsByIdea, practiceResultsOfChat } from "../src/core/practice-results.ts";

let seq = 0;
/** One problem posed and concluded, as a saved session holds it. */
function problem(conclusion: Record<string, unknown>, options: { target?: unknown; at?: number; refused?: boolean; dangling?: boolean } = {}): LhMessage[] {
	const n = ++seq, pose = `pose-${n}`, end = `end-${n}`, at = options.at ?? 1000 + n;
	const messages = [
		{ id: `a-${n}`, role: "assistant", timestamp: at - 2, content: [{ type: "toolCall", id: pose, name: "problem",
			arguments: { statement: "SECRET statement", mode: "composition", modelSolution: "SECRET solution", ...("target" in options ? { target: options.target } : { target: ["p-limit"] }) } }] },
		{ id: `r-${n}`, role: "toolResult", toolCallId: pose, toolName: "problem", content: [], isError: false, timestamp: at - 1 },
		{ id: `b-${n}`, role: "assistant", timestamp: at, content: [{ type: "toolCall", id: end, name: "conclude", arguments: { verdict: "SECRET verdict", rung: null, missClass: null, retest: false, ...conclusion } }] },
		{ id: `s-${n}`, role: "toolResult", toolCallId: end, toolName: "conclude", content: [], isError: options.refused === true, timestamp: at + 1 },
	];
	return (options.dangling ? messages.slice(0, 3) : messages) as unknown as LhMessage[];
}

const chat = (messages: LhMessage[], id = "c1", kind: "practice" | "teach" = "practice") => ({ id, title: `Session ${id}`, kind, messages });
const marksOf = (messages: LhMessage[]) => practiceResultsOfChat(chat(messages)).map((r) => r.mark);

test("each saved outcome maps to the mark the learner approved", () => {
	assert.deepEqual(marksOf(problem({ outcome: "solved" })), ["solved"]);
	assert.deepEqual(marksOf(problem({ outcome: "solvedWithHints", rung: "R2" })), ["hints"]);
	assert.deepEqual(marksOf(problem({ outcome: "surrendered" })), ["missed"]);
	assert.deepEqual(marksOf(problem({ outcome: "movedOn", missClass: "execution" })), ["missed"]);
});

test("a problem moved on from without a miss, or dismissed, does not count", () => {
	assert.deepEqual(marksOf(problem({ outcome: "movedOn" })), []);
	assert.deepEqual(marksOf(problem({ outcome: "movedOn", missClass: "null" })), []);
	const posed = problem({ outcome: "solved" }).slice(0, 2);
	assert.deepEqual(marksOf([...posed, ...concludedByDismissalPair("pose-x")]), []);
});

test("a refused or unanswered conclude never happened", () => {
	assert.deepEqual(marksOf(problem({ outcome: "solved" }, { refused: true })), []);
	assert.deepEqual(marksOf(problem({ outcome: "solved" }, { dangling: true })), []);
});

test("a result carries only the targets, mark, date and session", () => {
	const [result] = practiceResultsOfChat(chat(problem({ outcome: "solved" }, { at: 5000, target: ["p-limit", "p-slope"] })));
	assert.deepEqual(result, { targets: ["p-limit", "p-slope"], mark: "solved", at: 5000, chatId: "c1", chatTitle: "Session c1" });
	assert.ok(!JSON.stringify(result).includes("SECRET"));
});

test("problems with no target are left out", () => {
	assert.deepEqual(marksOf(problem({ outcome: "solved" }, { target: undefined })), []);
	assert.deepEqual(marksOf(problem({ outcome: "solved" }, { target: [] })), []);
});

test("values a model sent as encoded text still count", () => {
	const [result] = practiceResultsOfChat(chat(problem({ outcome: '"surrendered"' }, { target: '["p-limit"]' })));
	assert.equal(result?.mark, "missed");
	assert.deepEqual(result?.targets, ["p-limit"]);
});

test("teaching sessions and unreadable records give no results", () => {
	assert.deepEqual(practiceResultsOfChat(chat(problem({ outcome: "solved" }), "c1", "teach")), []);
	assert.deepEqual(practiceResultsOfChat({ id: "bad", title: "Bad", kind: "practice", messages: undefined as never }), []);
	assert.deepEqual(practiceResultsOfChat(chat([{ id: "x", role: "assistant", content: "text" } as unknown as LhMessage])), []);
});

test("a plugin problem counts like a built-in one", () => {
	const definition = preparePluginProblemType({ id: "code", label: "Coding problem", contractVersion: 1,
		tool: { toolName: "coding_problem", description: "Pose code" }, problemSchema: Type.Object({ starter: Type.String() }), submissionSchema: Type.String() });
	const input = { statement: "Implement f", mode: "composition", modelSolution: "x", target: ["p-slope"], payload: { starter: "" } };
	const snapshot = { protocolVersion: 1, problemId: "p-one", pluginId: "coding", typeId: "code", label: "Coding problem", contractVersion: 1,
		input, problemSchema: definition.problemSchema, submissionSchema: definition.submissionSchema, requiresSubmissionRefinement: false, requiresProcessing: true };
	const messages = [
		{ id: "a", role: "assistant", timestamp: 1, content: [{ type: "toolCall", id: "pp", name: "coding_problem", arguments: input }] },
		{ id: "r", role: "toolResult", toolCallId: "pp", toolName: "coding_problem", content: [], isError: false, details: { pluginProblem: snapshot } },
		{ id: "b", role: "assistant", timestamp: 9, content: [{ type: "toolCall", id: "pe", name: "conclude", arguments: { outcome: "solved" } }] },
		{ id: "s", role: "toolResult", toolCallId: "pe", toolName: "conclude", content: [], isError: false },
	] as unknown as LhMessage[];
	assert.deepEqual(practiceResultsOfChat(chat(messages)).map((r) => [r.targets, r.mark, r.at]), [[["p-slope"], "solved", 9]]);
});

const nodes = [{ id: "p-limit", name: "Limit" }, { id: "p-slope", name: "Slope of a line" }];

test("ideas list results newest first across sessions", () => {
	const later = practiceResultsOfChat(chat(problem({ outcome: "surrendered" }, { at: 9000 }), "c2"));
	const earlier = practiceResultsOfChat(chat([...problem({ outcome: "solved" }, { at: 2000 }), ...problem({ outcome: "solvedWithHints" }, { at: 4000, target: ["p-limit", "p-slope"] })], "c1"));
	const byIdea = practiceResultsByIdea([...later, ...earlier], nodes);
	assert.deepEqual(byIdea.get("p-limit")?.map((r) => [r.mark, r.at, r.chatId]), [["missed", 9000, "c2"], ["hints", 4000, "c1"], ["solved", 2000, "c1"]]);
	assert.deepEqual(byIdea.get("p-slope")?.map((r) => r.mark), ["hints"]);
});

test("targets written as names resolve to ideas, once each, and unknown ones are ignored", () => {
	const results = practiceResultsOfChat(chat(problem({ outcome: "solved" }, { target: ["limit", "p-limit", "p-deleted"] })));
	const byIdea = practiceResultsByIdea(results, nodes);
	assert.deepEqual([...byIdea.keys()], ["p-limit"]);
	assert.equal(byIdea.get("p-limit")?.length, 1);
});
