"use client";

import { useEffect, useRef, useState } from "react";
import {
	ArrowLeftIcon, ArrowRightIcon, BookOpenIcon, CheckIcon, GitBranchIcon, PencilIcon, PlayIcon, RotateCcwIcon,
} from "lucide-react";
import { useReducedMotionPreference } from "@/lib/use-reduced-motion";

const slides = [
	{
		label: "Why Cognera",
		title: "Learn any topic with a lesson that adapts to you.",
		description: "Choose how you study and how much time you have. Your answers shape what the tutor explains next.",
	},
	{
		label: "Teach",
		title: "Shape the lesson around you.",
		description: "Set your time budget and mix teaching methods. Ask for pictures and diagrams, then check what clicked with free-response or multiple-choice questions.",
	},
	{
		label: "Simulations",
		title: "Change something. See what happens.",
		description: "Try a controlled experiment inside a lesson. Change a variable, compare the results, and share what you observed with your tutor.",
	},
	{
		label: "Notebook & Practice",
		title: "Turn your notes into practice.",
		description: "Type notes or write with Apple Pencil, then start a practice session from a page. Work out an answer by hand and get feedback on where your reasoning went wrong.",
	},
	{
		label: "Knowledge",
		title: "See how your ideas connect.",
		description: "Explore the concepts and relationships from your lessons. Revisit a connection or use it as a starting point for your next session.",
	},
] as const;

function LearningCycle() {
	const [answer, setAnswer] = useState<string>();
	return <fieldset className="tour-question tour-reveal">
		<legend>At the peak of a throw, which part of the ball’s velocity is zero?</legend>
		<p className="tour-result">Pick an answer to see how the tutor responds.</p>
		{["Horizontal", "Vertical", "Both"].map(option => <button key={option} type="button" aria-pressed={answer === option} onClick={() => setAnswer(option)}>{option}</button>)}
		{answer && <div className="tour-feedback tour-reveal" role="status">
			<strong>{answer === "Vertical" ? "You found it" : "Separate the two directions"}</strong>
			<p>The ball stops rising for an instant but keeps moving sideways. Gravity still acts downward. How will its vertical speed change just after the peak?</p>
		</div>}
	</fieldset>;
}

function TeachingPreview() {
	const [choice, setChoice] = useState<"yes" | "no" | null>(null);
	const [minutes, setMinutes] = useState(15);
	const [freeResponse, setFreeResponse] = useState(false);
	return <div className="tour-lesson">
		<fieldset className="tour-question"><legend>Lesson time</legend>
			{[15, 25].map(time => <button key={time} type="button" aria-pressed={minutes === time} onClick={() => setMinutes(time)}>{time} min</button>)}
		</fieldset>
		<div className="tour-lesson-methods tour-reveal"><span><CheckIcon /> Pictures and Diagrams</span><span><CheckIcon /> Multiple Choice Questions</span></div>
		<div className="tour-lesson-diagram tour-reveal" aria-label="At the top of the arc, velocity points right and gravity points down" role="img">
			<span className="tour-velocity">Velocity <ArrowRightIcon /></span>
			<span className="tour-lesson-ball" />
			<span className="tour-gravity">↓ Gravity</span>
		</div>
		<button className="tour-demo-action" type="button" aria-pressed={freeResponse} onClick={() => setFreeResponse(value => !value)}>Free Response Questions</button>
		{freeResponse && <p className="tour-feedback tour-reveal">Explain why the ball keeps moving sideways as gravity pulls it down.</p>}
		<fieldset className="tour-question tour-reveal">
			<legend>At the top of its arc, is the ball still accelerating?</legend>
			{(["yes", "no"] as const).map(answer =>
				<button key={answer} type="button" aria-pressed={choice === answer} onClick={() => setChoice(answer)}>{answer === "yes" ? "Yes" : "No"}</button>
			)}
		</fieldset>
		<p className="tour-result" aria-live="polite">{choice === "yes" ? "Correct. Gravity still accelerates the ball downward." : choice === "no" ? "The upward velocity reaches zero. Gravity still acts downward." : "Choose an answer to see the feedback."}</p>
	</div>;
}

function SimulationPreview() {
	const [angle, setAngle] = useState(35);
	const [run, setRun] = useState(0);
	const [sharedAngle, setSharedAngle] = useState<number>();
	const canvas = useRef<HTMLCanvasElement>(null);
	const reduced = useReducedMotionPreference();
	const radians = angle * Math.PI / 180;
	const distance = 12 ** 2 * Math.sin(2 * radians) / 9.81;

	useEffect(() => {
		const surface = canvas.current;
		const ctx = surface?.getContext("2d");
		if (!surface || !ctx) return;
		const { width, height } = surface;
		const floor = height - 28;
		const margin = 26;
		const scale = (width - 2 * margin) / 16;
		const flight = 2 * 12 * Math.sin(radians) / 9.81;
		const point = (t: number) => [
			margin + 12 * Math.cos(radians) * t * scale,
			floor - (12 * Math.sin(radians) * t - 9.81 * t * t / 2) * scale,
		] as const;
		const theme = getComputedStyle(surface);
		const ink = theme.getPropertyValue("--lh-accent").trim() || "#14744a";
		const rule = theme.getPropertyValue("--border").trim() || "#dde6de";
		const muted = theme.getPropertyValue("--muted-foreground").trim() || "#839598";
		const start = performance.now();
		let frame = 0;
		function draw(now: number) {
			if (!ctx) return;
			const progress = reduced ? 1 : Math.min(1, (now - start) / 1050);
			ctx.clearRect(0, 0, width, height);
			ctx.lineWidth = 1;
			ctx.strokeStyle = rule;
			for (let x = margin; x <= width; x += scale * 2) {
				ctx.beginPath();
				ctx.moveTo(x, 12); ctx.lineTo(x, floor); ctx.stroke();
			}
			ctx.beginPath();
			ctx.moveTo(margin, floor); ctx.lineTo(width - margin, floor); ctx.stroke();
			ctx.strokeStyle = muted;
			ctx.setLineDash([5, 5]);
			ctx.beginPath();
			const baseline = Math.PI / 6;
			for (let i = 0; i <= 40; i++) {
				const t = (24 * Math.sin(baseline) / 9.81) * i / 40;
				ctx.lineTo(margin + 12 * Math.cos(baseline) * t * scale, floor - (12 * Math.sin(baseline) * t - 9.81 * t * t / 2) * scale);
			}
			ctx.stroke();
			ctx.setLineDash([]);
			ctx.strokeStyle = ink;
			ctx.lineWidth = 2.5;
			ctx.beginPath();
			for (let i = 0; i <= 40; i++) ctx.lineTo(...point(flight * progress * i / 40));
			ctx.stroke();
			ctx.beginPath();
			ctx.fillStyle = ink;
			ctx.arc(...point(flight * progress), 5, 0, Math.PI * 2);
			ctx.fill();
			if (progress < 1) frame = requestAnimationFrame(draw);
		}
		draw(start);
		return () => cancelAnimationFrame(frame);
	}, [radians, reduced, run]);

	return <div className="tour-simulation">
		<div className="tour-sim-heading"><strong>Ball trajectory</strong><span>Launch speed 12 m/s · no air resistance</span></div>
		<canvas ref={canvas} width={560} height={224} role="img" aria-label={`At ${angle} degrees, the ball lands ${distance.toFixed(1)} meters away.`} />
		<div className="tour-sim-controls">
			<label>Launch angle <output>{angle}°</output><input type="range" min={15} max={60} value={angle} onChange={event => setAngle(Number(event.target.value))} /></label>
			<button className="tour-icon" type="button" aria-label="Replay trajectory" onClick={() => setRun(value => value + 1)}><PlayIcon size={17} /></button>
		</div>
		<p className="tour-result" aria-live="polite">Distance <strong>{distance.toFixed(1)} m</strong> · 30° baseline: 12.7 m</p>
		<button className="tour-demo-action" type="button" onClick={() => setSharedAngle(angle)}>Share with tutor</button>
		{sharedAngle !== undefined && <p className="tour-feedback tour-reveal" key={sharedAngle} role="status">You tried {sharedAngle}°. How did changing the angle affect time in the air and sideways speed?</p>}
	</div>;
}

function NotebookPreview() {
	const [practicing, setPracticing] = useState(false);
	const [reviewed, setReviewed] = useState(false);
	return <div className="tour-notebook">
		<div className="tour-notebook-tabs"><span><BookOpenIcon /> Physics</span><span>{practicing ? "Practice from note" : "Motion notes"}</span></div>
		<div className="tour-paper" key={String(practicing)}>
			<p className="tour-reveal">{practicing ? "A 6 N force acts on a 2 kg ball. Find its acceleration." : "Newton’s second law"}</p>
			<p className="tour-ink tour-reveal">F = ma</p>
			<p className="tour-ink tour-reveal" data-slip={reviewed}>{practicing ? "a = 2 ÷ 6 = 0.33 m/s²" : "a = F ÷ m"}</p>
		</div>
		<p className={reviewed ? "tour-feedback tour-reveal" : "tour-result"} aria-live="polite">{reviewed ? "First slip: you flipped force and mass. Divide both sides of F = ma by 2 kg. The acceleration is 3 m/s²." : practicing ? "Sample handwritten answer" : "Use this note to generate a practice problem."}</p>
		{!reviewed && <button className="tour-demo-action" type="button" onClick={() => practicing ? setReviewed(true) : setPracticing(true)}><PencilIcon />{practicing ? "Review this answer" : "Practice from this note"}</button>}
	</div>;
}

const concepts = [
	{ title: "Net force", detail: "Add the forces acting on an object to find its net force." },
	{ title: "Acceleration", detail: "Net force divided by mass determines acceleration." },
	{ title: "Velocity", detail: "Acceleration changes an object’s velocity over time." },
] as const;

function KnowledgePreview() {
	const [selected, setSelected] = useState(1);
	const [sourceOpen, setSourceOpen] = useState(false);
	return <div className="tour-map">
		<div className="tour-map-graph" role="group" aria-label="Connected concepts">
			{concepts.map((concept, index) => <button className="tour-reveal" key={concept.title} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}>
				{concept.title}{index < concepts.length - 1 && <ArrowRightIcon className="tour-map-edge" aria-hidden="true" />}
			</button>)}
		</div>
		<div className="tour-map-detail" aria-live="polite"><GitBranchIcon /><p>{concepts[selected]?.detail}</p></div>
		<button className="tour-demo-action" type="button" aria-expanded={sourceOpen} onClick={() => setSourceOpen(value => !value)}><BookOpenIcon />{sourceOpen ? "Close source lesson" : "Open source lesson"}</button>
		{sourceOpen && <div className="tour-feedback tour-reveal"><strong>Projectile motion</strong><p>{concepts[selected]?.detail} In this lesson, we used that idea to explain the path of a thrown ball.</p></div>}
	</div>;
}

const previews = [LearningCycle, TeachingPreview, SimulationPreview, NotebookPreview, KnowledgePreview] as const;

export function FeatureTour({ slide, onSlideChange, onBack, onDone }: {
	slide: number;
	onSlideChange: (index: number) => void;
	onBack: () => void;
	onDone: () => void;
}) {
	const [replay, setReplay] = useState(0);
	const heading = useRef<HTMLHeadingElement>(null);
	const reduced = useReducedMotionPreference();
	const item = slides[slide]!;
	const Preview = previews[slide]!;
	const last = slide === slides.length - 1;

	useEffect(() => {
		heading.current?.focus({ preventScroll: true });
		heading.current?.closest(".onboarding-form-area")?.scrollTo({ top: 0 });
		heading.current?.closest(".onboarding-page")?.scrollTo({ top: 0 });
	}, [slide]);

	return <section className="onboarding-tour" aria-labelledby="tour-title" data-native-keyboard="true">
		<div className="tour-toolbar">
			<button className="onboarding-back" type="button" onClick={() => slide === 0 ? onBack() : onSlideChange(slide - 1)}><ArrowLeftIcon />Back</button>
			<button className="tour-quiet" type="button" onClick={onDone}>Skip tour</button>
		</div>
		<div className="tour-copy" key={slide}>
			<h2 id="tour-title" ref={heading} tabIndex={-1}>{item.title}</h2>
			<p>{item.description}</p>
			{slide === 0 && <p>Check what you can recall, work through what you missed, and come back to it later so it sticks.</p>}
		</div>
		<div className="tour-demo">
			<div className="tour-demo-header"><span>{item.label}</span><span>Interactive sample</span>
				{!reduced && Preview !== SimulationPreview && <button className="tour-icon" type="button" aria-label="Replay preview" onClick={() => setReplay(value => value + 1)}><RotateCcwIcon size={15} /></button>}
			</div>
			<div className="tour-demo-content" key={`${slide}-${replay}`}><Preview /></div>
		</div>
		<div className="tour-footer">
			<nav aria-label="Tour slides" className="tour-pagination">
				{slides.map(({ label }, index) => <button key={label} type="button" aria-label={label} aria-current={slide === index ? "step" : undefined} onClick={() => onSlideChange(index)} />)}
			</nav>
			<button className="onboarding-primary" type="button" onClick={() => last ? onDone() : onSlideChange(slide + 1)}>{last ? "Set your first goal" : slide === 0 ? "Explore features" : "Next feature"}<ArrowRightIcon aria-hidden="true" /></button>
		</div>
	</section>;
}
