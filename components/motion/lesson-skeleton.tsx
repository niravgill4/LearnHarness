/** Shown the moment a session is opened, while the server reads it. */
export function LessonSkeleton() {
	return <div className="lh-skeleton" role="status" aria-label="Opening session">
		<span /><span /><span /><span />
	</div>;
}
