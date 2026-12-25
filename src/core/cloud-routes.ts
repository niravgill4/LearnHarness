/**
 * Every API route and method, and what it may do in cloud mode, where one
 * server is shared by many accounts.
 *
 *   account      acts only for the signed-in account or a session it owns
 *   shared       the same answer for everyone; reads no learner data
 *   worker       called by the scheduler with its own credential
 *   unavailable  keeps its data in files on the server, so it is refused
 *                until that data is stored per account
 *
 * proxy.ts enforces this table. A route or method missing from it is refused,
 * and tests/cloud-routes.test.ts fails until it is added.
 */
export type CloudRouteAccess = "account" | "shared" | "worker" | "unavailable";
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export const CLOUD_ROUTES: Record<string, Partial<Record<Method, CloudRouteAccess>>> = {
	"/api/account": { DELETE: "account" },
	"/api/account/files": { GET: "account", DELETE: "account" },
	"/api/activity": { GET: "account" },
	"/api/activity/abort": { POST: "account" },
	"/api/auth/providers": { GET: "shared" },
	"/api/chat": { POST: "account" },
	"/api/chats": { GET: "account", POST: "account" },
	"/api/chats/[id]": { GET: "account", PUT: "account", DELETE: "account" },
	"/api/chats/[id]/artifact-ui": { POST: "account" },
	"/api/chats/[id]/dismiss": { POST: "account" },
	"/api/chats/[id]/images/[snapshotId]": { GET: "account" },
	"/api/chats/[id]/markdown": { GET: "account" },
	"/api/chats/[id]/settings": { PUT: "account" },
	"/api/chats/[id]/side-chats": { GET: "account", POST: "account" },
	"/api/chats/[id]/side-chats/[threadId]": { GET: "account", PATCH: "account" },
	"/api/chats/[id]/side-chats/[threadId]/stop": { POST: "account" },
	"/api/chats/[id]/steer": { POST: "account" },
	"/api/chats/[id]/stream": { GET: "account" },
	"/api/claude-code": { GET: "shared" }, // always reports "not installed"
	"/api/custom-provider": { GET: "unavailable", POST: "unavailable", PATCH: "unavailable", DELETE: "unavailable" },
	"/api/documents/convert": { POST: "account" }, // converts the upload and keeps nothing
	"/api/documents/office": { POST: "account" }, // stores rendered slides under the account's own folder
	"/api/documents/powerpoint": { POST: "account" },
	"/api/documents/upload": { POST: "account" },
	"/api/events": { GET: "account" },
	"/api/graph": { GET: "account" },
	"/api/graph/costs": { GET: "unavailable" },
	"/api/graph/coverage/extract": { POST: "account" },
	"/api/graph/import": { POST: "account" },
	"/api/graph/nodes/[id]": { DELETE: "unavailable" },
	"/api/graph/positions": { PUT: "account" },
	"/api/graph/practice": { GET: "account" },
	"/api/graph/render-settings": { GET: "unavailable", PUT: "unavailable" },
	"/api/graph/sources": { GET: "unavailable", POST: "unavailable", DELETE: "unavailable" },
	"/api/graph/status": { GET: "account" },
	"/api/internal/cloud-worker": { GET: "worker", POST: "worker" },
	"/api/jobs": { GET: "account" },
	"/api/keys": { GET: "account" },
	"/api/keys/[id]": { PUT: "account", DELETE: "account" },
	"/api/lesson-timing": { POST: "account" },
	"/api/models": { GET: "account" },
	"/api/notebook": { GET: "account", PUT: "account", PATCH: "account" },
	"/api/notebook/assets": { POST: "account" },
	"/api/notebook/assets/[id]": { GET: "account" },
	"/api/onboarding": { GET: "account", POST: "account" },
	"/api/plugins": { GET: "shared", POST: "unavailable" },
	"/api/plugins/[id]": { PUT: "unavailable" },
	"/api/plugins/[id]/assets/[...file]": { GET: "shared" },
	"/api/plugins/[id]/call": { POST: "account" }, // limited to CLOUD_PLUGINS operations
	// Not behind proxy.ts; its handler refuses in cloud mode.
	"/api/plugins/[id]/documents/markdown": { GET: "unavailable", POST: "unavailable", PUT: "unavailable", PATCH: "unavailable", DELETE: "unavailable" },
	"/api/reading-pace": { GET: "account", POST: "account" },
	"/api/search": { GET: "account" },
	"/api/settings": { GET: "account" },
	"/api/settings/[section]": { PUT: "account" },
	"/api/settings/prompts": { GET: "unavailable" },
	"/api/settings/prompts/[...segment]": { PUT: "unavailable", DELETE: "unavailable" },
	"/api/stt/token": { GET: "account" },
	"/api/subscriptions": { GET: "account", POST: "account" },
	"/api/subscriptions/browser": { GET: "account", POST: "account" },
	"/api/themes": { GET: "shared", POST: "unavailable" }, // built-in themes only
	"/api/themes/[id]": { DELETE: "unavailable" },
};

/** Built-in plugins that are on for everyone in cloud mode, with the only
 * operations a page may call. Neither changes a setting: those are shared. */
export const CLOUD_PLUGINS: Readonly<Record<string, readonly string[]>> = {
	"drawing-pad": ["get-settings", "get-session-poses"],
	"rich-code-blocks": ["get-settings"],
};

export const CLOUD_UNAVAILABLE = "This feature isn't available in cloud mode yet.";

const patterns = Object.entries(CLOUD_ROUTES).map(([route, methods]) => ({ parts: route.split("/").slice(1), methods }));

/** The declared access, or undefined for a route or method nobody declared. */
export function cloudRouteAccess(method: string, pathname: string): CloudRouteAccess | undefined {
	let parts: string[];
	try { parts = pathname.replace(/\/$/, "").split("/").slice(1).map(decodeURIComponent); }
	catch { return undefined; }
	const verb = (method === "HEAD" ? "GET" : method) as Method;
	let best: { score: string; methods: Partial<Record<Method, CloudRouteAccess>> } | undefined;
	for (const { parts: pattern, methods } of patterns) {
		const rest = pattern.at(-1)!.startsWith("[...");
		if (rest ? parts.length < pattern.length : parts.length !== pattern.length) continue;
		if (!pattern.every((part, i) => part.startsWith("[") ? parts[i] !== "" : part === parts[i])) continue;
		// As in Next, a fixed segment beats a parameter, leftmost first.
		const score = pattern.map((part) => part.startsWith("[...") ? "0" : part.startsWith("[") ? "1" : "2").join("");
		if (!best || score > best.score) best = { score, methods };
	}
	return best?.methods[verb];
}
