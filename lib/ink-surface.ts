import type { ViewPoint } from "./notebook-camera";

type Contacts = [ViewPoint] | [ViewPoint, ViewPoint];

export function usesNativeInkNavigation() {
	return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
		(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function smoothInkPressure(pressure: number, previous?: number) {
	const next = Number.isFinite(pressure) && pressure > 0 ? Math.min(1, pressure) : 0.5;
	return previous === undefined ? next : previous * 0.35 + next * 0.65;
}

/** WebKit can reserve touch gestures independently of its Pointer Events. */
export function bindInkSurface(
	host: HTMLElement,
	options: {
		drawing(): boolean;
		penActive(): boolean;
		panWithOneFinger(): boolean;
		onPinchStart(): void;
		onNavigate(before: Contacts, after: Contacts): void;
	},
) {
	let previous: Touch[] = [];
	const isInside = (target: EventTarget | null) => target instanceof Node && host.contains(target);
	const touch = (event: TouchEvent) => {
		const penActive = options.penActive();
		if ((penActive || (options.drawing() && isInside(event.target))) && event.cancelable)
			event.preventDefault();
		if (!usesNativeInkNavigation() || !options.drawing() || penActive) {
			previous = [];
			return;
		}
		const top = Array.from(event.touches).filter(touch =>
			isInside(touch.target) && (touch as Touch & { touchType?: string }).touchType !== "stylus",
		).slice(0, 2);
		if (top.length === 2 && previous.length < 2) options.onPinchStart();
		if (event.type === "touchmove" && (top.length === 2 || (top.length === 1 && options.panWithOneFinger())) &&
			top.length === previous.length &&
			top.every((touch, index) => touch.identifier === previous[index]?.identifier)) {
			const rect = host.getBoundingClientRect();
			const points = (touches: Touch[]) =>
				touches.map(touch => ({ x: touch.clientX - rect.left, y: touch.clientY - rect.top })) as Contacts;
			options.onNavigate(points(previous), points(top));
		}
		previous = top;
	};
	const suppressCallout = (event: Event) => {
		if ((options.penActive() || (options.drawing() && isInside(event.target))) && event.cancelable)
			event.preventDefault();
	};
	const touchEvents = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
	const calloutEvents = ["contextmenu", "selectstart", "gesturestart"] as const;
	for (const type of touchEvents) document.addEventListener(type, touch, { capture: true, passive: false });
	for (const type of calloutEvents) document.addEventListener(type, suppressCallout, true);
	return () => {
		for (const type of touchEvents) document.removeEventListener(type, touch, true);
		for (const type of calloutEvents) document.removeEventListener(type, suppressCallout, true);
	};
}
