"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { LayoutGroup, motion } from "motion/react";
import { CheckIcon } from "lucide-react";
import { CogneraMark } from "@/components/cognera-mark";
import { useWelcomeIntro, WelcomeWindow } from "./welcome-stage";
import { useReducedMotionPreference } from "@/lib/use-reduced-motion";

/** The account step has its headline beside the form, so these start at the next one. */
const story = [
	{ title: "Every great idea\nstarts with a spark.", description: "Bring the intelligence you trust. We’ll make room for your curiosity." },
	{ title: "Find your\nthinking partner.", description: "A new perspective. A clearer explanation. A way through the things that don’t quite click." },
	{ title: "Good learning\nhas its own rhythm.", description: "Room to read. Time to think. A lesson that moves with you." },
	{ title: "Follow an idea\nfurther.", description: "See what happens when a lesson becomes something you can explore." },
	{ title: "Your next idea\nis out there.", description: "Start with something that stays on your mind. See where it takes you." },
];
const stages = ["Account", "Models", "Pace", "Tour", "Curiosity"];
const SceneContext = createContext<{ setStep: (step: number) => void } | null>(null);
const ease = [.23, 1, .32, 1] as const;

export function OnboardingFrame({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	const [step, setStep] = useState(pathname === "/onboarding" ? 1 : 0);
	const controller = useMemo(() => ({ setStep }), []);
	const reduced = useReducedMotionPreference();
	const content = step > 0 ? story[step - 1] : undefined;
	const windowRef = useRef<HTMLDivElement>(null);
	const { intro, opening } = useWelcomeIntro(windowRef, pathname !== "/onboarding");
	const current = step < 3 ? Math.min(1, step) : step - 1;
	return <SceneContext.Provider value={controller}><main className="onboarding-page" data-scene={step} data-intro={intro} data-opening={opening || undefined}>
		<a href="#onboarding-form" className="onboarding-skip">Skip to account setup</a>
		<div className="onboarding-layout">
			<section className="onboarding-story" aria-label="Welcome to Cognera">
				<WelcomeWindow windowRef={windowRef} />
				{content && <motion.div className="onboarding-story-copy" key={step} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .22, ease }}><h2>{content.title}</h2><p>{content.description}</p></motion.div>}
			</section>
			<section className="onboarding-form-area" aria-label="Set up your workspace">
				<div className="onboarding-brand"><CogneraMark /><span>Cognera</span></div>
				{step > 0 && <LayoutGroup id="cognera-onboarding-progress"><nav aria-label="Setup progress" className="onboarding-progress"><ol>{stages.map((label, index) => <li key={label} aria-current={current === index ? "step" : undefined} data-complete={current > index}>
					{current === index && <motion.span className="onboarding-progress-selection" layoutId="current-step" transition={reduced ? { type: "tween", duration: 0 } : { type: "spring", stiffness: 450, damping: 30 }} />}
					<span className="onboarding-progress-number">{current > index ? <CheckIcon aria-hidden="true" /> : index + 1}</span><span className="onboarding-progress-label">{label}</span>
				</li>)}</ol></nav></LayoutGroup>}
				<div className="onboarding-form-content" id="onboarding-form" tabIndex={-1}>{children}</div>
				{step > 0 && <div className="onboarding-bottom"><p className="onboarding-footnote">Good things start with a question.</p><span aria-hidden="true">{current + 1} / {stages.length}</span></div>}
			</section>
		</div>
	</main></SceneContext.Provider>;
}

/** The route registers its scene without remounting the learning preview. */
export function OnboardingShell({ step, children }: { step: number; children: ReactNode }) {
	const controller = useContext(SceneContext);
	const reduced = useReducedMotionPreference();
	useEffect(() => { controller?.setStep(step); }, [controller, step]);
	return <motion.div className="onboarding-scene-content" key={step} initial={reduced || step === 0 ? false : { opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: reduced ? 0 : .2, ease }}>{children}</motion.div>;
}
