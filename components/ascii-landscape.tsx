"use client";

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ExternalLinkIcon, PauseIcon, PlayIcon, ShuffleIcon } from "lucide-react";
import { useReducedMotionPreference } from "@/lib/use-reduced-motion";

/** `focus` is the height, in percent, that stays in view when a wide window
 *  crops the scene, and `across` the width a tall sign-in window keeps. `bars` marks clips exported with black side bars. */
export const LANDSCAPES = [
	{ id: "rainforest-falls-mist", name: "Rainforest falls", color: "#b8d5aa", place: "A little room to grow.", tint: "#2f8a68", focus: 48, across: 50, bars: false },
	{ id: "lighthouse-storm", name: "Lighthouse in the storm", color: "#b8cddd", place: "A different point of view.", tint: "#3f7f9c", focus: 18, across: 86, bars: true },
	{ id: "cherry-blossom-river", name: "Cherry blossom river", color: "#e3b9cc", place: "Let your curiosity wander.", tint: "#5a8fa3", focus: 28, across: 56, bars: true },
	{ id: "camel-caravan-dusk", name: "Caravan at dusk", color: "#e4c69c", place: "There’s always more to discover.", tint: "#a04a6e", focus: 62, across: 57, bars: false },
	{ id: "autumn-pagoda-maples", name: "Autumn among the maples", color: "#e3b59c", place: "See where an idea takes you.", tint: "#a4508c", focus: 44, across: 80, bars: false },
	{ id: "balloon-valley-sunrise", name: "Valley sunrise balloons", color: "#f0c49e", place: "New heights, quiet horizons.", tint: "#4f86a8", focus: 26, across: 62, bars: false },
	{ id: "elephants-at-waterhole", name: "Elephants at the waterhole", color: "#d8ba8e", place: "Patience runs deep.", tint: "#5f9a7c", focus: 66, across: 40, bars: false },
	{ id: "floating-islands", name: "Floating islands", color: "#88d4ca", place: "Imagination knows no gravity.", tint: "#4c8fb8", focus: 42, across: 50, bars: true },
	{ id: "sea-cliff-puffins", name: "Sea cliff puffins", color: "#92c5c8", place: "Perched above the open sea.", tint: "#3b8f94", focus: 84, across: 50, bars: false },
] as const;
const SCENE_KEY = "cognera:landscape:v1";
const MOTION_KEY = "cognera:landscape-motion:v1";
export const LandscapeContext = createContext({ scene: 0, ready: true, paused: false, select: (_scene: number) => {}, shuffle: () => {}, toggle: () => {} });

/** Select once per document load, never during a form step or workspace navigation. */
export function LandscapeProvider({ children }: { children: ReactNode }) {
	const [scene, setScene] = useState(0);
	const [paused, setPaused] = useState(false);
	const [ready, setReady] = useState(false);
	const initialized = useRef(false);
	useEffect(() => {
		if (initialized.current) return;
		initialized.current = true;
		let previous = -1;
		try { previous = Number(sessionStorage.getItem(SCENE_KEY) ?? -1); setPaused(localStorage.getItem(MOTION_KEY) === "paused"); } catch { /* Private browsing can disable storage. */ }
		const candidates = LANDSCAPES.map((_, i) => i).filter(i => i !== previous);
		const next = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
		setScene(next); setReady(true);
		try { sessionStorage.setItem(SCENE_KEY, String(next)); } catch { /* Scene still works without persistence. */ }
	}, []);
	function select(next: number) {
		setScene(next);
		try { sessionStorage.setItem(SCENE_KEY, String(next)); } catch { /* Optional preference. */ }
	}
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
	return <LandscapeContext.Provider value={{ scene, ready, paused, select, shuffle, toggle }}><div className="landscape-world" style={{ "--landscape-accent": selected.color, "--landscape-tint": selected.tint } as CSSProperties}>{children}</div></LandscapeContext.Provider>;
}

/** A lesson keeps one landscape for life: the same id always picks the same scene. */
export function landscapeIndexFor(id: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
	return ((hash ^ (hash >>> 15)) >>> 0) % LANDSCAPES.length;
}

/** The still under every clip, cropped the same way so the two line up. */
function stillStyle(index: number, small: boolean): CSSProperties {
	const { id, focus } = LANDSCAPES[index]!;
	return { "--landscape-still": `url(/landscapes/${small ? "small/" : ""}${id}.webp)`, "--landscape-focus": `${focus}%` } as CSSProperties;
}

/** Whether clips may play at all: not with reduced motion or data saving. */
function useClipsAllowed(): boolean {
	const reduced = useReducedMotionPreference();
	const [saveData, setSaveData] = useState(false);
	useEffect(() => {
		const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
		setSaveData(connection?.saveData === true);
	}, []);
	return !reduced && !saveData;
}

/** One muted, looping clip. It fades in over its still on the first frame, so
 *  the picture is complete before, during and without the download. */
function Clip({ scene, small, playing }: { scene: number; small: boolean; playing: boolean }) {
	const video = useRef<HTMLVideoElement>(null);
	const [shown, setShown] = useState(false);
	const [failed, setFailed] = useState(false);
	const source = `/landscapes/${small ? "small/" : ""}${LANDSCAPES[scene]!.id}.mp4`;
	// Removing a playing element does not stop its download; dropping the source does.
	useEffect(() => {
		const element = video.current;
		if (!element) return;
		element.setAttribute("src", source);
		return () => { element.pause(); element.removeAttribute("src"); element.load(); };
	}, [source]);
	useEffect(() => {
		const element = video.current;
		if (!element || failed) return;
		if (playing) void element.play()?.catch(() => { /* The still remains when autoplay is blocked. */ });
		else element.pause();
	}, [playing, failed, source]);
	if (failed) return null;
	return <video ref={video} data-shown={shown || undefined} muted loop playsInline preload="auto" disablePictureInPicture tabIndex={-1} onPlaying={() => setShown(true)} onError={() => setFailed(true)} />;
}

/** A window onto one of the nine ASCII videos, at full strength. Decorative and
 *  never focusable. It fills its frame; the frame decides size and corners.
 *  Offscreen, hidden and paused windows stop decoding, and reduced motion or
 *  data saving leaves the still. */
export function AsciiLandscape({ className = "", scene: fixed, small = false }: {
	className?: string;
	/** A set scene instead of the shared, shuffled one. */
	scene?: number;
	/** Use the light copy, for frames under about 300px wide. */
	small?: boolean;
}) {
	const shared = useContext(LandscapeContext);
	const scene = fixed ?? shared.scene;
	const ready = fixed !== undefined || shared.ready;
	const allowed = useClipsAllowed();
	const root = useRef<HTMLDivElement>(null);
	const [visible, setVisible] = useState(false);
	const [hidden, setHidden] = useState(false);
	useEffect(() => {
		const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => setVisible(entries.at(-1)?.isIntersecting ?? false), { threshold: .01 });
		if (!observer) setVisible(true);
		else if (root.current) observer.observe(root.current);
		const visibility = () => setHidden(document.hidden);
		visibility(); document.addEventListener("visibilitychange", visibility);
		return () => { observer?.disconnect(); document.removeEventListener("visibilitychange", visibility); };
	}, []);
	// A clip that has started stays mounted offscreen, so coming back is instant.
	const [started, setStarted] = useState(false);
	useEffect(() => { if (visible && !shared.paused) setStarted(true); }, [visible, shared.paused]);
	const { id, bars } = LANDSCAPES[scene]!;
	return <div ref={root} className={`ascii-landscape ${className}`} data-landscape={id} data-bars={(bars && !small) || undefined} aria-hidden="true" style={ready ? stillStyle(scene, small) : undefined}>
		{ready && allowed && started && <Clip key={`${id}${small}`} scene={scene} small={small} playing={visible && !hidden && !shared.paused} />}
	</div>;
}

/** A session's scene in a list: a still that plays while its row is hovered
 *  or focused, so a long list never decodes more than one clip. */
export function AsciiThumb({ scene, className = "" }: { scene: number; className?: string }) {
	const { paused } = useContext(LandscapeContext);
	const allowed = useClipsAllowed();
	const root = useRef<HTMLSpanElement>(null);
	const [on, setOn] = useState(false);
	useEffect(() => {
		const row = root.current?.closest("a,button");
		if (!row) return;
		const play = () => setOn(true), stop = () => setOn(false);
		row.addEventListener("pointerenter", play); row.addEventListener("pointerleave", stop);
		row.addEventListener("focus", play); row.addEventListener("blur", stop);
		return () => {
			row.removeEventListener("pointerenter", play); row.removeEventListener("pointerleave", stop);
			row.removeEventListener("focus", play); row.removeEventListener("blur", stop);
		};
	}, []);
	return <span ref={root} className={`ascii-thumb ${className}`} aria-hidden="true" style={stillStyle(scene, true)}>{on && allowed && !paused && <Clip scene={scene} small playing />}</span>;
}

/** A small window at the edge of a dialog; the shared scene unless one is set. */
export function LandscapeCorner({ scene }: { scene?: number }) {
	return <div className="landscape-corner" aria-hidden="true"><AsciiLandscape scene={scene} small /></div>;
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

/** The sidebar's window: always the shared scene, with the same two controls. */
export function LandscapeMiniature() {
	return <div className="landscape-miniature"><AsciiLandscape small /><LandscapeControls compact /></div>;
}
