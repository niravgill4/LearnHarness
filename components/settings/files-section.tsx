"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangleIcon } from "lucide-react";
import { HostDialog } from "@/components/host-dialog";

type Item = { id: string; kind: "pdf" | "slides"; size: number; uploadedAt: string | null; name: string | null; lesson: string | null };
type Listing = { used: number; limit: number; namesMissing: boolean; files: Item[] };

const megabytes = (bytes: number) => bytes && bytes < 1024 * 1024 ? "Under 1 MB" : `${Math.round(bytes / (1024 * 1024))} MB`;
const label = (file: Item) => file.name ?? (file.kind === "slides" ? "Slides" : "PDF");

/** The account's uploaded PDFs and slides, which count toward its storage limit.
 * Renders nothing where the server keeps no uploads. */
export function FilesSection() {
	const [listing, setListing] = useState<Listing | null>(null);
	const [unavailable, setUnavailable] = useState(false);
	const [error, setError] = useState("");
	const [chosen, setChosen] = useState<Item | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState("");

	const load = useCallback(async () => {
		try {
			const response = await fetch("/api/account/files", { cache: "no-store" });
			const body = await response.json();
			if (!response.ok) throw new Error(body.error);
			if (!body.available) return setUnavailable(true);
			setListing(body);
			setError("");
		} catch {
			setError("Your files could not be loaded. Reopen this section to retry.");
		}
	}, []);

	useEffect(() => { void load(); }, [load]);

	function choose(file: Item | null) {
		setDeleteError("");
		setChosen(file);
	}

	async function remove(file: Item) {
		setDeleting(true);
		setDeleteError("");
		try {
			const response = await fetch("/api/account/files", {
				method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: file.id }),
			});
			// Already gone is what was asked for.
			if (!response.ok && response.status !== 404) {
				const body = await response.json().catch(() => null);
				throw new Error(body?.error ?? "That file could not be deleted. Try again.");
			}
			await load();
			setChosen(null);
		} catch (cause) {
			setDeleteError(cause instanceof Error ? cause.message : "That file could not be deleted. Try again.");
		} finally {
			setDeleting(false);
		}
	}

	if (unavailable) return null;

	return (
		<section className="border-t border-border pt-4" aria-labelledby="account-files-heading">
			<h3 id="account-files-heading" className="text-xs font-medium text-foreground">Your files</h3>
			{listing ? (
				<p className="text-xs text-muted-foreground">
					{megabytes(listing.used)} of {megabytes(listing.limit)} used by uploaded PDFs and slides.
				</p>
			) : !error && <p role="status" className="text-xs text-muted-foreground">Loading your files…</p>}
			{error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}

			{listing && listing.files.length > 0 && (
				<ul className="mt-3 max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border">
					{listing.files.map((file) => (
						<li key={file.id} className="flex items-center justify-between gap-3 px-3 py-2">
							<div className="min-w-0">
								<strong className="block truncate text-xs font-medium text-foreground">{label(file)}</strong>
								<p className="truncate text-xs text-muted-foreground">
									{[
										file.lesson ? `In “${file.lesson}”` : listing.namesMissing ? null : "Not in a saved lesson",
										megabytes(file.size),
										file.uploadedAt ? new Date(file.uploadedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null,
									].filter(Boolean).join(" · ")}
								</p>
							</div>
							<button
								type="button"
								aria-label={`Delete ${label(file)}`}
								onClick={() => choose(file)}
								className="shrink-0 rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 cursor-pointer"
							>
								Delete
							</button>
						</li>
					))}
				</ul>
			)}

			{chosen && (
				<HostDialog
					open
					onClose={() => {
						if (deleting) return "blocked";
						choose(null);
						return "closed";
					}}
					backdropProps={{ className: "lh-scrim fixed inset-0 z-50 flex items-center justify-center" }}
					frame={
						<div
							role="dialog"
							aria-modal="true"
							aria-label="Delete file"
							onClick={(e) => e.stopPropagation()}
							className="w-[28rem] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-card p-6 shadow-2xl"
						/>
					}
				>
					<div className="flex items-center gap-3">
						<div className="flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive shrink-0">
							<AlertTriangleIcon className="size-5" />
						</div>
						<div className="min-w-0">
							<h2 className="text-base font-semibold text-foreground break-words">Delete {label(chosen)}?</h2>
							<p className="text-xs text-muted-foreground">This action is permanent and cannot be undone.</p>
						</div>
					</div>

					<div className="mt-4 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-xs text-destructive/90 leading-relaxed">
						Your lessons stay, but the tutor won’t be able to open this file again.
					</div>

					{deleteError && <p role="alert" className="mt-3 text-xs text-destructive">{deleteError}</p>}

					<div className="mt-6 flex items-center justify-end gap-2.5">
						<button
							type="button"
							disabled={deleting}
							onClick={() => choose(null)}
							className="rounded-xl border border-border px-3.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
						>
							Cancel
						</button>
						<button
							type="button"
							disabled={deleting}
							onClick={() => void remove(chosen)}
							className="rounded-xl bg-destructive px-4 py-2 text-xs font-semibold text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
						>
							{deleting ? "Deleting…" : "Delete file"}
						</button>
					</div>
				</HostDialog>
			)}
		</section>
	);
}
