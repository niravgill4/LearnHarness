"use client";

// Small, compositor-only motion helpers. Each one does nothing under reduced
// motion or where the Web Animations API is missing (server render, tests).
import { useLayoutEffect, useRef, type RefObject } from "react";

export const EASE_OUT = "cubic-bezier(.23,1,.32,1)";

function canMove(element: Element | null): element is HTMLElement {
	return !!element && typeof (element as HTMLElement).animate === "function"
		&& !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function rise(element: Element, delay = 0, x = 0, y = 10) {
	if (!canMove(element)) return;
	element.animate(
		[{ opacity: 0, translate: `${x}px ${y}px` }, { opacity: 1, translate: "0px 0px" }],
		{ duration: 320, delay, easing: EASE_OUT, fill: "backwards" },
	);
}

/** New children added at the end of a list rise in. What was there when the
 *  list mounted, and nodes swapped in place, stay still. */
export function useArrivals(ref: RefObject<HTMLElement | null>) {
	useLayoutEffect(() => {
		const list = ref.current;
		if (!list || typeof MutationObserver !== "function") return;
		let count = list.childElementCount;
		const observer = new MutationObserver(() => {
			const grew = list.childElementCount - count;
			count = list.childElementCount;
			if (grew > 0 && grew < 4 && list.lastElementChild) rise(list.lastElementChild);
		});
		observer.observe(list, { childList: true });
		return () => observer.disconnect();
	}, [ref]);
}

/** When `key` changes, the container's children come in one after another.
 *  A numeric key also sets the side they come from: forward from the right. */
export function useCascade(ref: RefObject<HTMLElement | null>, key: string | number) {
	const previous = useRef(key);
	useLayoutEffect(() => {
		const before = previous.current;
		previous.current = key;
		if (before === key || !ref.current) return;
		const x = typeof key === "number" && typeof before === "number" ? (key > before ? 22 : -22) : 0;
		Array.from(ref.current.children).forEach((child, index) => rise(child, Math.min(index, 6) * 35, x, x ? 0 : 10));
	}, [ref, key]);
}

/** A closing panel fades out instead of vanishing. React has already let go of
 *  it, so an inert copy plays the exit and removes itself. */
export function useExitGhost(ref: RefObject<HTMLElement | null>, mounted: boolean) {
	useLayoutEffect(() => {
		const element = ref.current;
		if (!mounted || !element) return;
		return () => {
			if (!canMove(element)) return;
			const ghost = element.cloneNode(true) as HTMLElement;
			const scrolled = Array.from(element.querySelectorAll("*"), (node, index) => [index, node.scrollTop] as const).filter(([, top]) => top > 0);
			// Strict mode runs cleanups on nodes that stay; only a removed one gets a ghost.
			queueMicrotask(() => {
				if (element.isConnected) return;
				for (const node of [ghost, ...ghost.querySelectorAll("*")]) for (const name of ["id", "data-testid", "role", "data-interaction-layer", "data-interaction-popup-host", "name", "autofocus"]) node.removeAttribute(name);
				ghost.classList.add("lh-ghost");
				ghost.setAttribute("aria-hidden", "true");
				ghost.inert = true;
				document.body.appendChild(ghost);
				const nodes = ghost.querySelectorAll("*");
				for (const [index, top] of scrolled) if (nodes[index]) nodes[index]!.scrollTop = top;
				const done = () => ghost.remove();
				ghost.animate([{ opacity: 1, scale: "1" }, { opacity: 0, scale: "0.985" }], { duration: 160, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
				window.setTimeout(done, 400);
			});
		};
	}, [ref, mounted]);
}
