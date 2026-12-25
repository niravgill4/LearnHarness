"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRightIcon, ArrowUpIcon, SquareIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { PathInput } from "@/components/path-input";
import { AttachFilesButton } from "@/components/attach-files-button";
import { ATTACH_IMAGE_EVENT, ATTACHMENT_PREPARATION_EVENT, loadPdfAttachment, type AttachedPdf, type StudyAttachment } from "@/lib/file-attachments";
import { PDF_ATTACHMENT_MAX_PAGES } from "@/lib/pdf-attachment-limits";
import { useOptionalInteractionLayers } from "./interaction-layers";
import { isInteractionScopeEligible } from "./plugin-input-focus";

function PdfAttachmentDetails({ attachment, update }: {
	attachment: AttachedPdf;
	update: (pdf: AttachedPdf["pdf"]) => void;
}) {
	const { total, pages, file, textOnly } = attachment.pdf;
	const [first, setFirst] = useState(1);
	const [last, setLast] = useState(Math.min(total, PDF_ATTACHMENT_MAX_PAGES));
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	async function applyRange() {
		if (!file) return;
		setBusy(true);
		setError("");
		try { update(await loadPdfAttachment(file, { first, last })); }
		catch (cause) { setError(cause instanceof Error ? cause.message : "Could not read those pages."); }
		finally { setBusy(false); }
	}
	return <div className="min-w-0 space-y-1 text-xs">
		<p className="break-all font-medium">{attachment.name}</p>
		{attachment.pdf.storedId ? <p className="text-muted-foreground">{attachment.pdf.renderedSlides ? "Slides rendered · full deck" : "Uploaded · full PDF"}</p> : pages ? <>
			<p className="text-muted-foreground">Pages {pages.first}–{pages.last} of {total}</p>
			{pages.text.trim() && <label className="flex items-center gap-2 text-muted-foreground">
				<input type="checkbox" checked={!!textOnly} onChange={event => update({ ...attachment.pdf, textOnly: event.target.checked })} />
				Use text only for models without vision
			</label>}
		</> : <>
			<p className="text-muted-foreground">Choose up to {PDF_ATTACHMENT_MAX_PAGES} of {total} pages.</p>
			<div className="flex flex-wrap items-center gap-2">
				<label>From <input className="w-14 rounded border bg-background p-1" type="number" min={1} max={total} value={first} onChange={event => setFirst(event.target.valueAsNumber || 1)} /></label>
				<label>To <input className="w-14 rounded border bg-background p-1" type="number" min={first} max={total} value={last} onChange={event => setLast(event.target.valueAsNumber || 1)} /></label>
				<button className="rounded border px-2 py-1" type="button" disabled={busy || first < 1 || last > total || last < first || last - first + 1 > PDF_ATTACHMENT_MAX_PAGES} onClick={() => void applyRange()}>
					{busy ? "Reading…" : "Attach pages"}
				</button>
			</div>
		</>}
		{error && <p role="alert" className="text-destructive">{error}</p>}
	</div>;
}

/** Keeps the chat's controller-owned toolbar in its existing data scope. */
export const ComposerToolbarContext = createContext<ReactNode>(null);

/**
 * The chat composer — content row ONLY (the persistent rounded shell lives in
 * the chat view's overlay, so the shell can later morph chat → question
 * without remounting).
 */
export function enterAction(state: {
	busy: boolean;
	canSend: boolean;
	nextProblem?: boolean;
}): "stop" | "send" | "next" | "none" {
	if (state.busy) return state.canSend ? "send" : "stop";
	if (state.canSend) return "send";
	if (state.nextProblem) return "next";
	return "none";
}

/**
 * Session composer with local keystroke state. The owning Chat keeps the
 * current draft in a ref for send/dictation, so typing doesn't rerender the
 * transcript; revision signals explicit parent-driven draft resets.
 */
export function ChatSessionComposer({
	busy,
	value,
	revision,
	onChange,
	onSend,
	onStop,
	sendAllowed,
	dictationActive,
	autoFocus,
	inputRef,
	onEscape,
	placeholder,
	nextProblem,
	onNext,
	pendingInput = false,
	attachedImages,
	onAttachedImagesChange,
}: {
	busy: boolean;
	value: string;
	revision: number;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	sendAllowed: boolean;
	dictationActive: boolean;
	autoFocus?: boolean;
	inputRef?: React.RefObject<HTMLDivElement | null>;
	onEscape?: () => void;
	placeholder?: string;
	nextProblem?: boolean;
	onNext?: () => void;
	pendingInput?: boolean;
	attachedImages?: StudyAttachment[];
	onAttachedImagesChange?: (images: StudyAttachment[] | ((prev: StudyAttachment[]) => StudyAttachment[])) => void;
}) {
	const [draft, setDraft] = useState(value);
	useLayoutEffect(() => { setDraft(value); }, [revision, value]);
	const canSend = sendAllowed && (draft.trim().length > 0 || dictationActive || pendingInput || Boolean(attachedImages && attachedImages.length > 0));
	const applyDraft = useCallback((next: string) => {
		setDraft(next);
		onChange(next);
	}, [onChange]);

	return (
		<Composer
			busy={busy}
			value={draft}
			onChange={applyDraft}
			onSend={onSend}
			onStop={onStop}
			canSend={canSend}
			autoFocus={autoFocus}
			inputRef={inputRef}
			onEscape={onEscape}
			placeholder={placeholder}
			nextProblem={nextProblem}
			onNext={onNext}
			attachedImages={attachedImages}
			onAttachedImagesChange={onAttachedImagesChange}
		/>
	);
}

export function Composer({
	busy,
	value,
	onChange,
	onSend,
	onStop,
	canSend,
	autoFocus,
	inputRef,
	onEscape,
	placeholder = "Ask, answer, or steer the lesson…",
	nextProblem = false,
	onNext,
	defaultDropTarget = true,
	fileInsertion = true,
	toolbar,
	sendLabel,
	attachedImages,
	onAttachedImagesChange,
}: {
	busy: boolean;
	value: string;
	onChange: (v: string) => void;
	onSend: () => void;
	onStop: () => void;
	canSend: boolean;
	autoFocus?: boolean;
	inputRef?: React.RefObject<HTMLDivElement | null>;
	onEscape?: () => void;
	placeholder?: string;
	nextProblem?: boolean;
	onNext?: () => void;
	defaultDropTarget?: boolean;
	fileInsertion?: boolean;
	toolbar?: ReactNode;
	sendLabel?: string;
	attachedImages?: StudyAttachment[];
	onAttachedImagesChange?: (images: StudyAttachment[] | ((prev: StudyAttachment[]) => StudyAttachment[])) => void;
}) {
	const controller = useOptionalInteractionLayers();
	const inheritedToolbar = useContext(ComposerToolbarContext);
	const [localImages, setLocalImages] = useState<StudyAttachment[]>([]);
	const effectiveImages = attachedImages ?? localImages;
	const [preparing, setPreparing] = useState(0);
	const waitingForPages = preparing > 0 || effectiveImages.some(item => "pdf" in item && !item.pdf.pages && !item.pdf.storedId);

	const act = () => {
		const action = enterAction({ busy, canSend, nextProblem });
		if (action === "stop") onStop();
		else if (action === "send" && !waitingForPages) onSend();
		else if (action === "next") onNext?.();
	};

	const ownInputRef = useRef<HTMLDivElement>(null);
	const editorRef = inputRef ?? ownInputRef;

	useEffect(() => {
		const el = editorRef.current;
		if (!el) return;
		const handler = (e: Event) => {
			const detail = (e as CustomEvent<StudyAttachment[]>).detail;
			if (Array.isArray(detail)) {
				if (onAttachedImagesChange) {
					onAttachedImagesChange((prev) => [...prev, ...detail]);
				} else {
					setLocalImages((prev) => [...prev, ...detail]);
				}
			}
		};
		el.addEventListener(ATTACH_IMAGE_EVENT, handler);
		const preparation = (event: Event) => {
			const delta = (event as CustomEvent<number>).detail;
			setPreparing(count => Math.max(0, count + delta));
		};
		el.addEventListener(ATTACHMENT_PREPARATION_EVENT, preparation);
		return () => {
			el.removeEventListener(ATTACH_IMAGE_EVENT, handler);
			el.removeEventListener(ATTACHMENT_PREPARATION_EVENT, preparation);
		};
	}, [editorRef, onAttachedImagesChange]);

	const removeImage = (id: string) => {
		if (onAttachedImagesChange) {
			onAttachedImagesChange((prev) => prev.filter((img) => img.id !== id));
		} else {
			setLocalImages((prev) => prev.filter((img) => img.id !== id));
		}
	};

	const handleAttachImages = (newImages: StudyAttachment[]) => {
		if (onAttachedImagesChange) {
			onAttachedImagesChange((prev) => [...prev, ...newImages]);
		} else {
			setLocalImages((prev) => [...prev, ...newImages]);
		}
	};

	return (
		<form
			data-testid="composer"
			className="session-composer flex flex-col gap-2 p-4"
			onSubmit={(e) => {
				e.preventDefault();
				act();
			}}
		>
			{preparing > 0 && <p role="status" className="px-1 text-xs text-muted-foreground">Preparing attachments…</p>}
			{/* Attached image preview chips */}
			{effectiveImages.length > 0 && (
				<div className="flex flex-wrap gap-2 px-1 pt-1 pb-1">
					{effectiveImages.map((img) => (
						<div
							key={img.id}
							className="group relative flex items-center gap-2 rounded-xl border border-border bg-card/90 px-2 py-1.5 shadow-sm"
						>
							{"pdf" in img ? <PdfAttachmentDetails attachment={img} update={pdf => {
								const update = (items: StudyAttachment[]) => items.map(item => item.id === img.id ? { id: img.id, name: img.name, pdf } : item);
								(onAttachedImagesChange ?? setLocalImages)(update);
							}} /> : "officeText" in img ? (
								<div className="min-w-0 space-y-1 text-xs">
									<p className="break-all font-medium">{img.name}</p>
									<p className="text-muted-foreground">{img.officeImages?.length && !img.textOnly ? `Extracted text and ${img.officeImages.length} embedded pictures` : "Extracted text"}</p>
									{/\.pptx$/i.test(img.name) && <p className="text-muted-foreground">Full slide layout and drawn shapes aren’t rendered.</p>}
									{img.omittedImages && <p className="text-muted-foreground">Some pictures could not be included.</p>}
									{!!img.officeImages?.length && <label className="flex items-center gap-2 text-muted-foreground">
										<input type="checkbox" checked={!!img.textOnly} onChange={event => {
											const textOnly = event.target.checked;
											(onAttachedImagesChange ?? setLocalImages)(items => items.map(item => item.id === img.id ? { ...img, textOnly } : item));
										}} />
										Use text only
									</label>}
								</div>
							) : <><img
								src={`data:${img.mimeType};base64,${img.data}`}
								alt={img.name}
								className="size-8 rounded-lg object-cover border border-border/40"
							/>
							<span className="max-w-[120px] truncate text-xs text-foreground font-medium">{img.name}</span></>}
							<button
								type="button"
								onClick={() => removeImage(img.id)}
								aria-label={`Remove ${img.name}`}
								className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
							>
								<XIcon className="size-3" />
							</button>
						</div>
					))}
				</div>
			)}

			<PathInput
				ref={editorRef}
				value={value}
				onValueChange={onChange}
				defaultDropTarget={defaultDropTarget}
				fileInsertion={fileInsertion}
				onKeyDown={(e) => {
					if (!isInteractionScopeEligible(e.currentTarget, controller)) return;
					if (e.key === "Escape" && onEscape) {
						controller?.claimEscape(e);
						e.preventDefault();
						e.stopPropagation();
						onEscape();
						return;
					}
					if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
						e.preventDefault();
						act();
					}
				}}
				placeholder={placeholder}
				autoFocus={autoFocus}
				className="field-sizing-content lh-input max-h-48 min-h-12 w-full resize-none bg-transparent px-2 py-2 outline-none placeholder:text-muted-foreground"
			/>
			<div className="composer-toolbar flex w-full items-end gap-2">
				<AttachFilesButton editorRef={editorRef} onAttachImages={handleAttachImages} />
				<div className="min-w-0 flex-1">{toolbar ?? inheritedToolbar}</div>
				{nextProblem && !busy && !canSend ? (
					<button
						type="submit"
						data-testid="next-problem-button"
						aria-label="Next problem"
						className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 font-sans text-xs font-medium tracking-normal text-primary-foreground transition-colors hover:bg-primary/90 apple-btn-tactile cursor-pointer"
					>
						Next problem
						<ArrowRightIcon className="size-4" />
					</button>
				) : (
					<button
						type="submit"
						aria-label={busy && !canSend ? "Stop" : (sendLabel ?? "Send")}
						disabled={!busy && (!canSend || waitingForPages)}
						className={cn(
							"flex size-11 shrink-0 items-center justify-center rounded-full transition-colors apple-btn-tactile cursor-pointer",
							busy && !canSend
								? "bg-foreground text-background hover:bg-foreground/85"
								: "bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-35",
						)}
					>
						{busy && !canSend ? <SquareIcon className="size-4" /> : <ArrowUpIcon className="size-5" />}
					</button>
				)}
			</div>
		</form>
	);
}
