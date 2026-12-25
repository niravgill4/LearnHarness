"use client";

import { useContext, useEffect, useRef, useState, type AnimationEvent, type CSSProperties, type RefObject } from "react";
import { ExternalLinkIcon, PauseIcon, PlayIcon, ShuffleIcon } from "lucide-react";
import { AsciiLandscape, LANDSCAPES, LandscapeContext } from "@/components/ascii-landscape";
import { useReducedMotionPreference } from "@/lib/use-reduced-motion";

/** `wait` holds the page until the picture can be shown, `open` plays the
 *  full-screen opening, `rest` only brings the words in. */
export type Intro = "wait" | "open" | "rest";

const SEEN_KEY = "cognera:welcome-intro:v1";
const HOLD_MS = 520;
const SETTLE_MS = 1150;

/** Once a tab session, the landscape fills the screen and then settles into its
 *  window. Only transforms move, so it stays smooth while the video plays.
 *  A click or key press finishes it at once. */
export function useWelcomeIntro(windowRef: RefObject<HTMLDivElement | null>, firstPage: boolean) {
	const [intro, setIntro] = useState<Intro>(firstPage ? "wait" : "rest");
	const [opening, setOpening] = useState(false);
	const { scene, ready } = useContext(LandscapeContext);
	const played = useRef(false);
	const sceneRef = useRef(scene);
	sceneRef.current = scene;
	useEffect(() => {
		if (played.current || !ready) return;
		const frame = windowRef.current;
		let seen = false;
		try { seen = sessionStorage.getItem(SEEN_KEY) === "1"; } catch { /* Storage may be off. */ }
		if (!firstPage || seen || !frame?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			played.current = true;
			setIntro("rest");
			return;
		}
		let animation: Animation | undefined;
		let cancelled = false;
		const stopListening = () => { window.removeEventListener("pointerdown", skip); window.removeEventListener("keydown", skip); };
		// Skipping also drops the cascade's wait, so the form is there at once.
		function skip() {
			stopListening();
			animation?.finish();
			setIntro("rest");
		}
		function open() {
			if (cancelled || !frame) return;
			played.current = true;
			try { sessionStorage.setItem(SEEN_KEY, "1"); } catch { /* It just plays again next time. */ }
			const box = frame.getBoundingClientRect();
			const scale = Math.max(window.innerWidth / box.width, window.innerHeight / box.height) * 1.04;
			const x = window.innerWidth / 2 - (box.left + box.width / 2);
			const y = window.innerHeight / 2 - (box.top + box.height / 2);
			const full = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
			setIntro("open");
			setOpening(true);
			animation = frame.animate(
				[{ transform: full, opacity: 0 }, { transform: full, opacity: 1, offset: .2 }, { transform: full, opacity: 1, offset: HOLD_MS / (HOLD_MS + SETTLE_MS), easing: "cubic-bezier(.76,0,.18,1)" }, { transform: "none", opacity: 1 }],
				{ duration: HOLD_MS + SETTLE_MS, fill: "backwards" },
			);
			animation.onfinish = () => { stopListening(); setOpening(false); };
			window.addEventListener("pointerdown", skip);
			window.addEventListener("keydown", skip);
		}
		// Wait for the still, so the opening never shows an empty black window.
		const still = new Image();
		const timer = window.setTimeout(open, 1200);
		still.onload = still.onerror = () => { window.clearTimeout(timer); open(); };
		still.src = `/landscapes/${LANDSCAPES[sceneRef.current]!.id}.webp`;
		return () => {
			if (played.current) return;
			cancelled = true;
			window.clearTimeout(timer);
			still.onload = still.onerror = null;
		};
	}, [ready, firstPage, windowRef]);
	return { intro, opening };
}

/** The picture drifts a few pixels against the pointer. It eases toward the
 *  target each frame and stops asking for frames once it arrives. */
function useDrift(layer: RefObject<HTMLDivElement | null>, on: boolean) {
	useEffect(() => {
		const element = layer.current;
		if (!element || !on || !window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
		let frame = 0, x = 0, y = 0, toX = 0, toY = 0;
		const step = () => {
			x += (toX - x) * .06; y += (toY - y) * .06;
			element.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
			frame = Math.abs(toX - x) + Math.abs(toY - y) > .05 ? requestAnimationFrame(step) : 0;
		};
		const move = (event: PointerEvent) => {
			toX = (.5 - event.clientX / window.innerWidth) * 18;
			toY = (.5 - event.clientY / window.innerHeight) * 14;
			frame ||= requestAnimationFrame(step);
		};
		window.addEventListener("pointermove", move, { passive: true });
		return () => { window.removeEventListener("pointermove", move); cancelAnimationFrame(frame); element.style.transform = ""; };
	}, [layer, on]);
}

/** The landscape window: the next scene wipes in over the last one, and the
 *  bar along its foot picks among all nine. */
export function WelcomeWindow({ windowRef }: { windowRef: RefObject<HTMLDivElement | null> }) {
	const { scene, ready, paused, select, shuffle, toggle } = useContext(LandscapeContext);
	const reduced = useReducedMotionPreference();
	const [layers, setLayers] = useState<number[]>([]);
	const media = useRef<HTMLDivElement>(null);
	useDrift(media, !reduced && !paused);
	useEffect(() => {
		if (!ready) return;
		setLayers(previous => previous.at(-1) === scene ? previous : [...previous.filter(item => item !== scene).slice(-1), scene]);
	}, [scene, ready]);
	const settle = (event: AnimationEvent) => { if (event.target === event.currentTarget) setLayers(previous => previous.slice(-1)); };
	const selected = LANDSCAPES[scene]!;
	return <div ref={windowRef} className="welcome-window">
		<div ref={media} className="welcome-media">
			{layers.map((item, index) => <div key={item} className="welcome-layer" data-entering={index > 0 || undefined} onAnimationEnd={settle} style={{ "--across": `${LANDSCAPES[item]!.across}%` } as CSSProperties}>
				<AsciiLandscape scene={item} />
			</div>)}
		</div>
		<div className="welcome-dock" role="group" aria-label="Landscape settings">
			<p className="welcome-scene-name" aria-live="polite">{ready && <span key={selected.id}>{selected.name}</span>}</p>
			<ul className="welcome-scenes">{LANDSCAPES.map((item, index) => <li key={item.id}>
				<button type="button" aria-label={`Show ${item.name}`} title={item.name} aria-pressed={ready && index === scene} onClick={() => select(index)} style={{ backgroundImage: `url(/landscapes/thumb/${item.id}.webp)` }} />
			</li>)}</ul>
			<div className="welcome-dock-actions">
				<button type="button" className="welcome-shuffle" onClick={shuffle} aria-label="Change landscape" title="Change landscape"><ShuffleIcon aria-hidden="true" /></button>
				<button type="button" onClick={toggle} disabled={reduced} aria-pressed={paused || reduced} aria-label={reduced ? "Animation off: reduced motion" : paused ? "Play landscape animation" : "Pause landscape animation"} title={reduced ? "Reduced motion is on" : paused ? "Play animation" : "Pause animation"}>{paused || reduced ? <PlayIcon aria-hidden="true" /> : <PauseIcon aria-hidden="true" />}</button>
				<a href="https://www.ascii-magic.com/ascii" target="_blank" rel="noopener noreferrer" aria-label="Landscape artwork by ASCII Magic (opens in new tab)" title="Art by ASCII Magic"><ExternalLinkIcon aria-hidden="true" /></a>
			</div>
		</div>
	</div>;
}
