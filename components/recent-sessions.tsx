"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AsciiThumb, landscapeIndexFor } from "@/components/ascii-landscape";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { timeAgo } from "@/components/sidebar";
import type { ChatListItem } from "@/src/core";

const STEPS = [
	{ phase: "probe", label: "Finding your starting point" },
	{ phase: "plan", label: "Planning a path" },
	{ phase: "teach", label: "Building understanding" },
] as const;

/** What the session is doing right now, in the learner's words. */
function sessionState(chat: ChatListItem): string {
	if (chat.busy) return "Working…";
	if (chat.pendingQuestion) return "Waiting for your answer";
	if (chat.kind === "practice") return chat.pendingProblem ? "Problem waiting" : "Practice";
	return STEPS.find((step) => step.phase === chat.phase)?.label ?? "Building understanding";
}

/** The latest sessions, each with its own landscape. The sidebar keeps the
 *  full, searchable list; this is the way back into the last few. */
export function RecentSessions({ limit = 4 }: { limit?: number }) {
	const [chats, setChats] = useState<ChatListItem[] | null>(null);
	const asked = useRef(0);
	const applied = useRef(0);
	// Answers never go back in time, and a failed one keeps the list.
	const read = useCallback(() => {
		const request = ++asked.current;
		fetch("/api/chats", { cache: "no-store" })
			.then(async (res) => {
				if (!res.ok) return;
				const body = (await res.json()) as { chats: ChatListItem[] };
				if (request < applied.current) return;
				applied.current = request;
				setChats(body.chats ?? []);
			})
			.catch(() => { /* The list on screen stays. */ });
	}, []);
	useEffect(read, [read]);
	useServerEvent("chats-changed", read);
	useServerEvent("turn-settled", read);
	useServerResync(read);
	if (!chats?.length) return null;
	return (
		<section className="recent-sessions" aria-labelledby="recent-sessions-title" data-testid="recent-sessions">
			<h2 id="recent-sessions-title">Sessions</h2>
			<ul>
				{chats.slice(0, limit).map((chat) => {
					const step = chat.phase === "probe" ? 0 : chat.phase === "plan" ? 1 : 2;
					return (
						<li key={chat.id}>
							<Link href={`/chat/${chat.id}`} className="recent-session">
								<AsciiThumb scene={landscapeIndexFor(chat.id)} />
								<span className="recent-session-text">
									<strong>{chat.title}</strong>
									<span>{timeAgo(chat.updatedAt)}</span>
									<span className="recent-session-state">
										{chat.kind !== "practice" && (
											<span className="recent-session-steps" aria-hidden="true">
												{STEPS.map((item, i) => <i key={item.phase} data-state={i < step ? "done" : i === step ? "now" : "next"} />)}
											</span>
										)}
										<span>{sessionState(chat)}</span>
									</span>
								</span>
							</Link>
						</li>
					);
				})}
			</ul>
		</section>
	);
}
