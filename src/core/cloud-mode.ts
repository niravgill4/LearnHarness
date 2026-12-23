/**
 * Cloud mode: one server shared by signed-in accounts. The server's disk,
 * environment and installed programs belong to the operator, never to a
 * learner, so features that assume "this computer is the learner's" refuse.
 *
 * NEXT_PUBLIC_* names are read literally because Next inlines them at build
 * time; this must agree with lib/supabase/server.ts createClient(). A Vercel
 * deployment is always shared, even with incomplete account configuration.
 */
export function cloudMode(): boolean {
	return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
		|| process.env.VERCEL === "1";
}

export const CLOUD_FILES_UNAVAILABLE =
	"Files on a computer can't be opened in cloud mode. Ask the learner to attach the file or paste the relevant part.";
