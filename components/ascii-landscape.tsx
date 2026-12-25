"use client";

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ExternalLinkIcon, PauseIcon, PlayIcon, ShuffleIcon } from "lucide-react";
import { useReducedMotionPreference } from "@/lib/use-reduced-motion";
import { AsciiLandscapeRenderer, type AsciiEdge, type AsciiScene } from "@/lib/ascii-landscape-renderer";

export const LANDSCAPES = [
	{ id: "rainforest-falls-mist", name: "Rainforest falls", color: "#b8d5aa", place: "A little room to grow.", tint: "#2f8a68", inset: 0 },
	{ id: "lighthouse-storm", name: "Lighthouse in the storm", color: "#b8cddd", place: "A different point of view.", tint: "#3f7f9c", inset: 0.055 },
	{ id: "cherry-blossom-river", name: "Cherry blossom river", color: "#e3b9cc", place: "Let your curiosity wander.", tint: "#5a8fa3", inset: 0.055 },
	{ id: "camel-caravan-dusk", name: "Caravan at dusk", color: "#e4c69c", place: "There’s always more to discover.", tint: "#a04a6e", inset: 0 },
	{ id: "autumn-pagoda-maples", name: "Autumn among the maples", color: "#e3b59c", place: "See where an idea takes you.", tint: "#a4508c", inset: 0 },
	{ id: "balloon-valley-sunrise", name: "Valley sunrise balloons", color: "#f0c49e", place: "New heights, quiet horizons.", tint: "#4f86a8", inset: 0 },
	{ id: "elephants-at-waterhole", name: "Elephants at the waterhole", color: "#d8ba8e", place: "Patience runs deep.", tint: "#5f9a7c", inset: 0 },
	{ id: "floating-islands", name: "Floating islands", color: "#88d4ca", place: "Imagination knows no gravity.", tint: "#4c8fb8", inset: 0.055 },
	{ id: "sea-cliff-puffins", name: "Sea cliff puffins", color: "#92c5c8", place: "Perched above the open sea.", tint: "#3b8f94", inset: 0 },
] as const;
const NO_EDGE = (): AsciiEdge => [0, 0, 0, 0];
const SCENE_KEY = "cognera:landscape:v1";
const MOTION_KEY = "cognera:landscape-motion:v1";
const LandscapeContext = createContext({ scene: 0, paused: false, shuffle: () => {}, toggle: () => {} });

/** Select once per document load, never during a form step or workspace navigation. */
export function LandscapeProvider({ children }: { children: ReactNode }) {
	const [scene, setScene] = useState(0);
	const [paused, setPaused] = useState(false);
	const initialized = useRef(false);
	useEffect(() => {
		if (initialized.current) return;
		initialized.current = true;
		let previous = -1;
		try { previous = Number(sessionStorage.getItem(SCENE_KEY) ?? -1); setPaused(localStorage.getItem(MOTION_KEY) === "paused"); } catch { /* Private browsing can disable storage. */ }
		const candidates = LANDSCAPES.map((_, i) => i).filter(i => i !== previous);
		const next = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
		setScene(next);
		try { sessionStorage.setItem(SCENE_KEY, String(next)); } catch { /* Scene still works without persistence. */ }
	}, []);
	function shuffle() {
		setScene(previous => {
			const next = (previous + 1 + Math.floor(Math.random() * (LANDSCAPES.length - 1))) % LANDSCAPES.length;
			try { sessionStorage.setItem(SCENE_KEY, String(next)); } catch { /* Optional preference. */ }
			return next;
		});
	}
	function toggle() {
		setPaused(previous => {
			try { localStorage.setItem(MOTION_KEY, previous ? "play" : "paused"); } catch { /* Optional preference. */ }
			return !previous;
		});
	}
	const selected = LANDSCAPES[scene]!;
	return <LandscapeContext.Provider value={{ scene, paused, shuffle, toggle }}><div className="landscape-world" style={{ "--landscape-accent": selected.color, "--landscape-tint": selected.tint } as CSSProperties}>{children}</div></LandscapeContext.Provider>;
}

const sceneFor = (index: number): AsciiScene => {
	const { id, tint, inset } = LANDSCAPES[index]!;
	return { id, tint, inset, clip: `/landscapes/clear/${id}.mp4`, still: `/landscapes/clear/${id}.webp` };
};

/** A lesson keeps one landscape for life: the same id always picks the same scene. */
export function landscapeIndexFor(id: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
	return ((hash ^ (hash >>> 15)) >>> 0) % LANDSCAPES.length;
}

/** Small printed ASCII still of a scene: session thumbnails and the sidebar. */
export function landscapeThumb(index: number, wide = false): CSSProperties {
	const file = `/landscapes/ascii/${LANDSCAPES[index]!.id}${wide ? "-wide" : ""}`;
	return { "--ascii-still": `url(${file}.webp)`, "--ascii-still-dark": `url(${file}-dark.webp)` } as CSSProperties;
}

/** The landscape, printed live in characters. Decorative and never focusable;
 *  the printed still shows underneath until the first frame, and stays when the
 *  browser has no WebGL. Reduced motion and data saving draw one still frame. */
export function AsciiLandscape({ className = "", scene: fixed, cell = 13, edge = NO_EDGE, focus = 0.5 }: {
	className?: string;
	/** A set scene instead of the shared, shuffled one. */
	scene?: number;
	/** Character height in CSS pixels. */
	cell?: number;
	/** How far the art thins out into the page at a given width. Must be a
	 *  stable function (module scope), since a new one redraws the surface. */
	edge?: (width: number) => AsciiEdge;
	focus?: number;
}) {
	const shared = useContext(LandscapeContext);
	const { paused } = shared;
	const scene = fixed ?? shared.scene;
	const reduced = useReducedMotionPreference();
	const root = useRef<HTMLDivElement>(null);
	const renderer = useRef<AsciiLandscapeRenderer | null>(null);
	const [visible, setVisible] = useState(false);
	const [hidden, setHidden] = useState(false);
	const [saveData, setSaveData] = useState(false);
	const [ready, setReady] = useState(false);
	const selected = LANDSCAPES[scene]!;
	useEffect(() => {
		const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
		setSaveData(connection?.saveData === true);
		const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => setVisible(entries.at(-1)?.isIntersecting ?? false), { threshold: .01 });
		if (!observer) setVisible(true);
		else if (root.current) observer.observe(root.current);
		const visibility = () => setHidden(document.hidden);
		visibility(); document.addEventListener("visibilitychange", visibility);
		return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", visibility); };
	}, []);
	useEffect(() => {
		const host = root.current;
		if (!host || typeof ResizeObserver === "undefined") return;
		const canvas = document.createElement("canvas");
		host.append(canvas);
		const instance = AsciiLandscapeRenderer.create(canvas, { cell, edge, focus }, () => setReady(true));
		renderer.current = instance;
		const surface = host.parentElement;
		const move = (event: PointerEvent) => {
			if (event.pointerType !== "mouse") return;
			const box = host.getBoundingClientRect();
			const at: [number, number] = [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
			instance?.point(at[0] >= 0 && at[0] <= 1 && at[1] >= 0 && at[1] <= 1 ? at : null);
		};
		const leave = () => instance?.point(null);
		if (instance && !reduced) {
			surface?.addEventListener("pointermove", move, { passive: true });
			surface?.addEventListener("pointerleave", leave);
		}
		return () => {
			surface?.removeEventListener("pointermove", move);
			surface?.removeEventListener("pointerleave", leave);
			instance?.dispose();
			canvas.getContext("webgl")?.getExtension("WEBGL_lose_context")?.loseContext();
			canvas.remove();
			renderer.current = null;
			setReady(false);
		};
	}, [cell, edge, focus, reduced]);
	const moving = !reduced && !saveData;
	useEffect(() => {
		if (visible) renderer.current?.show(sceneFor(scene), moving, !reduced);
	}, [scene, moving, reduced, visible, cell, edge, focus]);
	useEffect(() => {
		renderer.current?.setRunning(moving && !paused, visible && !hidden);
	}, [moving, paused, visible, hidden, cell, edge, focus]);
	return <div ref={root} className={`ascii-landscape ${className}`} data-landscape={selected.id} data-drawn={ready || undefined} aria-hidden="true" style={landscapeThumb(LANDSCAPES.indexOf(selected), true)} />;
}

/** One small ASCII still, such as beside a session in a list. */
export function AsciiThumb({ scene, className = "" }: { scene: number; className?: string }) {
	return <span className={`ascii-thumb ${className}`} aria-hidden="true" style={landscapeThumb(scene)} />;
}

/** A still strip for the corner of a dialog; the shared scene unless one is set. */
export function LandscapeCorner({ scene }: { scene?: number }) {
	const shared = useContext(LandscapeContext);
	return <div className="landscape-corner" style={landscapeThumb(scene ?? shared.scene, true)} aria-hidden="true" />;
}

export function LandscapeControls({ compact = false }: { compact?: boolean }) {
	const { scene, paused, shuffle, toggle } = useContext(LandscapeContext);
	const reduced = useReducedMotionPreference();
	const selected = LANDSCAPES[scene]!;
	return <div className={`landscape-controls${compact ? " landscape-controls-compact" : ""}`} role="group" aria-label="Landscape settings">
		<div className="landscape-caption"><span className="landscape-dot" aria-hidden="true" /><span aria-live="polite">{selected.name}</span></div>
		<div className="landscape-control-actions">
			<button type="button" onClick={shuffle} aria-label="Change landscape" title="Change landscape"><ShuffleIcon aria-hidden="true" /></button>
			<button type="button" onClick={toggle} disabled={reduced} aria-pressed={paused || reduced} aria-label={reduced ? "Animation off: reduced motion" : paused ? "Play landscape animation" : "Pause landscape animation"} title={reduced ? "Reduced motion is on" : paused ? "Play animation" : "Pause animation"}>{paused || reduced ? <PlayIcon aria-hidden="true" /> : <PauseIcon aria-hidden="true" />}</button>
			{!compact && <a href="https://www.ascii-magic.com/ascii" target="_blank" rel="noopener noreferrer" aria-label="Landscape artwork by ASCII Magic (opens in new tab)" title="Art by ASCII Magic"><ExternalLinkIcon aria-hidden="true" /></a>}
		</div>
	</div>;
}

export function LandscapeMiniature() {
	const { scene, shuffle } = useContext(LandscapeContext);
	const selected = LANDSCAPES[scene]!;
	return <button type="button" className="landscape-miniature" onClick={shuffle} title="Change landscape" aria-label={`Change landscape. Current scene: ${selected.name}`} style={landscapeThumb(scene, true)}><span>{selected.name}</span><ShuffleIcon aria-hidden="true" /></button>;
}
