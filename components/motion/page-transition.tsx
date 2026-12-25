"use client";

import * as React from "react";
import { usePathname } from "next/navigation";

// React's ViewTransition ships in the React that Next bundles for app routes.
// Elsewhere (tests) it is missing and the page renders as it is.
const Transition = (React as unknown as { ViewTransition?: React.ComponentType<{ children: React.ReactNode; default: string; enter: string; exit: string }> }).ViewTransition;

/** Moving between pages fades the old one out and lifts the new one in, while
 *  the sidebar stays put. */
export function PageTransition({ children }: { children: React.ReactNode }) {
	const pathname = usePathname();
	if (!Transition) return children;
	return <Transition key={pathname} default="none" enter="lh-page-in" exit="lh-page-out">{children}</Transition>;
}
