"use client";

import { useSyncExternalStore } from "react";

const query = "(prefers-reduced-motion: reduce)";
// Without matchMedia the preference is unknown, so motion stays off.
const snapshot = () => window.matchMedia?.(query).matches ?? true;
const serverSnapshot = () => true;
function subscribe(onChange: () => void) {
	const media = window.matchMedia?.(query);
	if (!media) return () => {};
	media.addEventListener("change", onChange);
	return () => media.removeEventListener("change", onChange);
}

/** Responds immediately when the OS preference changes in an open page. */
export function useReducedMotionPreference() {
	return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
