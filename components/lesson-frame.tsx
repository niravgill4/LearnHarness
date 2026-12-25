"use client";

import { useEffect, useMemo, useRef } from "react";
import { CheckIcon } from "lucide-react";
import { AsciiLandscape, landscapeIndexFor } from "@/components/ascii-landscape";
import { latestTree, type PopupMessage } from "@/components/plan-block";
import { useStickToBottomContext } from "use-stick-to-bottom";
import { derivedNodeStatus, derivePlanStatuses } from "@/src/core";

/** The lesson's own landscape, in a window behind the top bar. It opens tall
 *  above the title and closes to a band as the lesson scrolls (LessonTitle
 *  reports the distance), so text never runs over the picture. */
export function LessonLandscape({ chatId }: { chatId: string }) {
	return <div className="lesson-landscape lh-window" aria-hidden="true"><AsciiLandscape scene={landscapeIndexFor(chatId)} /></div>;
}

/** The lesson title, large, at the start of the transcript. While it is on
 *  screen the top bar's copy steps back; both open the same rename field. */
export function LessonTitle({ title, onRename }: { title: string; onRename: () => void }) {
	const ref = useRef<HTMLDivElement>(null);
	const { scrollRef } = useStickToBottomContext();
	useEffect(() => {
		const element = ref.current;
		const page = element?.closest<HTMLElement>(".session-page");
		if (!element || !page || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver((entries) => {
			// Opening a lesson jumps to the end, so one batch can hold both states.
			page.toggleAttribute("data-title-visible", entries.at(-1)?.isIntersecting ?? false);
		}, { root: scrollRef.current, threshold: 0.35 });
		observer.observe(element);
		// The window closes at the speed of the scroll. Written to the style
		// directly: nothing here renders per frame.
		const scroller = scrollRef.current;
		const fold = () => page.style.setProperty("--lesson-scroll", `${Math.min(400, Math.max(0, Math.round(scroller?.scrollTop ?? 0)))}px`);
		fold();
		scroller?.addEventListener("scroll", fold, { passive: true });
		return () => { observer.disconnect(); scroller?.removeEventListener("scroll", fold); page.removeAttribute("data-title-visible"); page.style.removeProperty("--lesson-scroll"); };
	}, [scrollRef]);
	return (
		<div ref={ref} className="lesson-title">
			<h1><button type="button" onClick={onRename} title="Rename this session">{title}</button></h1>
		</div>
	);
}

/** The plan beside the lesson on wide windows, in learning order. Statuses are
 *  derived from the learner's checks, exactly as in the full plan. */
export function PlanRail({ messages, onOpen }: { messages: readonly PopupMessage[]; onOpen: () => void }) {
	const tree = useMemo(() => latestTree(messages), [messages]);
	const statuses = useMemo(
		() => (tree ? derivePlanStatuses(tree, messages as Parameters<typeof derivePlanStatuses>[1]) : null),
		[tree, messages],
	);
	if (!tree?.nodes.length) return null;
	return (
		<aside className="lesson-rail" aria-label="The plan" data-testid="plan-rail">
			<h2>The plan</h2>
			<ol>
				{tree.nodes.map((node) => {
					const status = statuses ? derivedNodeStatus(statuses, node.id) : "upcoming";
					const current = statuses?.current === node.id;
					return (
						<li key={node.id} data-status={status} aria-current={current ? "step" : undefined}>
							<span className="lesson-rail-mark" aria-hidden="true">{status !== "upcoming" && !current && <CheckIcon />}</span>
							<span>{node.title}</span>
						</li>
					);
				})}
			</ol>
			<button type="button" onClick={onOpen}>Open the full plan</button>
		</aside>
	);
}
