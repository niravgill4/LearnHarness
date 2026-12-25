"use client";

/**
 * Practice results on the Knowledge map: the data feed, the key that explains
 * the rings, and the list on an idea's card. graph-canvas.ts draws the rings.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useServerEvent, useServerResync } from "@/components/server-events";
import type { PracticeMark, PracticeResult } from "@/src/core";

/** Theme tokens for each mark; the canvas resolves them to hex. */
export const PRACTICE_MARK_TOKENS: Record<PracticeMark, string> = {
	solved: "--lh-success",
	hints: "--lh-warning",
	missed: "--lh-error",
};

/** Whether rings are shown, per device like the map's camera, so it works
 * where the server keeps no display settings. */
const SHOWN_STORAGE_KEY = "lh.graph.practiceRings.v1";
const LISTED = 5;

export function usePracticeRings(): [boolean, (shown: boolean) => void] {
	const [shown, setShown] = useState(true);
	useEffect(() => {
		try { if (localStorage.getItem(SHOWN_STORAGE_KEY) === "off") setShown(false); } catch { /* storage blocked */ }
	}, []);
	const change = useCallback((next: boolean) => {
		setShown(next);
		try { localStorage.setItem(SHOWN_STORAGE_KEY, next ? "on" : "off"); } catch { /* best-effort */ }
	}, []);
	return [shown, change];
}

/** Results read apart from the map, so a failure never blocks it. They are
 * read again with the map (`refresh`) and when a session changes or a turn
 * ends. A failed read keeps the last results. */
export function usePracticeResults(refresh: number): PracticeResult[] {
	const [results, setResults] = useState<PracticeResult[]>([]);
	const [tick, setTick] = useState(0);
	const reread = () => setTick((t) => t + 1);
	useServerEvent("chats-changed", reread);
	useServerEvent("turn-settled", reread);
	useServerResync(reread);
	useEffect(() => {
		let cancelled = false;
		fetch("/api/graph/practice")
			.then((res) => { if (!res.ok) throw new Error("practice results unavailable"); return res.json() as Promise<{ results: PracticeResult[] }>; })
			.then((body) => { if (!cancelled) setResults(body.results); })
			.catch((err) => console.error("[graph] practice results failed:", err));
		return () => { cancelled = true; };
	}, [refresh, tick]);
	return results;
}

const KEY: { mark: PracticeMark | null; label: string; dash?: string; width?: number; cap?: "round" }[] = [
	{ mark: "solved", label: "Solved", width: 1.6 },
	{ mark: "hints", label: "Needed hints", width: 1.6, dash: "3.2 2.1" },
	{ mark: "missed", label: "Missed", width: 2.2, dash: "0.1 3.1", cap: "round" },
	{ mark: null, label: "Not practiced" },
];

// Sits below the canvas, not over it, so it never hides an idea.
export function PracticeKey({ shown, onChange }: { shown: boolean; onChange: (shown: boolean) => void }) {
	return (
		<div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
			<label className="flex cursor-pointer items-center gap-1.5 text-foreground">
				<input type="checkbox" checked={shown} onChange={(e) => onChange(e.target.checked)} className="accent-primary" />
				Practice rings
			</label>
			{shown && KEY.map((item) => (
				<span key={item.label} className="flex items-center gap-1">
					<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
						<circle cx="9" cy="9" r="4" fill="var(--primary)" />
						{item.mark && (
							<circle cx="9" cy="9" r="7.4" fill="none" stroke={`var(${PRACTICE_MARK_TOKENS[item.mark]})`}
								strokeWidth={item.width} strokeDasharray={item.dash} strokeLinecap={item.cap} />
						)}
					</svg>
					{item.label}
				</span>
			))}
		</div>
	);
}

const RESULT_LABEL: Record<PracticeMark, string> = { solved: "Solved", hints: "Solved with hints", missed: "Missed" };

function shortDate(at: number): string {
	const date = new Date(at);
	const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
	return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year });
}

/** An idea's latest results, newest first; each opens its session. */
export function PracticeList({ results }: { results: readonly PracticeResult[] | undefined }) {
	if (!results?.length) return null;
	return (
		<div className="mt-3 flex flex-col">
			<div className="text-xs text-muted-foreground">Practice</div>
			{results.slice(0, LISTED).map((result, index) => (
				<Link
					key={`${result.chatId}-${result.at}-${index}`}
					href={`/chat/${encodeURIComponent(result.chatId)}`}
					title={result.chatTitle}
					scroll={false}
					className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-sm transition-colors hover:bg-accent"
				>
					<span style={{ color: `var(${PRACTICE_MARK_TOKENS[result.mark]})` }}>{RESULT_LABEL[result.mark]}</span>
					<span className="text-xs tabular-nums text-muted-foreground">{shortDate(result.at)}</span>
				</Link>
			))}
		</div>
	);
}
