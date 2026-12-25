import Link from "next/link";
import { AsciiLandscape } from "@/components/ascii-landscape";

/** A page or session that is gone: say so, and offer the way back. */
export default function NotFound() {
	return (
		<main className="lh-missing">
			<div className="lh-missing-art lh-window" aria-hidden="true"><AsciiLandscape /></div>
			<div className="lh-missing-copy">
				<h1>This page isn’t here</h1>
				<p>The session may have been deleted, or the link may be wrong.</p>
				<div className="lh-missing-actions">
					<Link href="/">Go home</Link>
					<Link href="/chat/new">Start a new session</Link>
				</div>
			</div>
		</main>
	);
}
