import type { AgentTool } from "@earendil-works/pi-agent-core";
import { cloudMode } from "../../core/cloud-mode.ts";

/** Tools whose input is a path on the server's disk. */
const PATH_TOOLS = new Set(["read", "ls", "find", "grep", "show_image", "pdf"]);

/** In cloud mode the disk is the operator's, so path tools are never offered.
 * file-access.ts refuses them independently; this keeps them out of the prompt. */
export function withoutPathTools(tools: Record<string, AgentTool<any>>): Record<string, AgentTool<any>> {
	if (!cloudMode()) return tools;
	return Object.fromEntries(Object.entries(tools).filter(([name]) => !PATH_TOOLS.has(name)));
}

/** Appended last, so it overrides the file guidance in the shared fragments. */
export const CLOUD_FILES_PROMPT = `## Files in this session

This session runs in the cloud. You cannot open files by path: the read, ls, find, grep, show_image and pdf tools are not available, and \`visual\` cannot take an \`image\` path. Disregard any earlier guidance about using them. If the learner refers to a file, ask them to attach it or paste the relevant part.`;
