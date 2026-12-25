import type { Model } from "@earendil-works/pi-ai";
import { onWebSubscriptionPacket, webSubscriptionRequest, webSubscriptionsEnabled } from "./subscription-runtime.ts";
import type { ChatGPTStatus } from "../core/contracts/chatgpt.ts";
import type { AdmissionScope, NoDispatchKind } from "./chatgpt-request-cycle.ts";
import { eventUserId, getActiveUserId, getActiveUserKeys } from "../core/user-auth-context.ts";
import { isFakeModel } from "../core/contracts/models.ts";
export type { ChatGPTStatus } from "../core/contracts/chatgpt.ts";
export interface Stamp { epoch: number; authorityRevision: number; revision: number }
interface StatusValue extends Stamp { status: ChatGPTStatus }
interface ModelsValue extends StatusValue { accountId: string | null; models: { id: string; name: string }[] }
interface LeaseValue extends Stamp { accessToken: string; accountId: string }
interface Pending { op: string; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
interface ConnectionState {
 status: ChatGPTStatus; stamp: Stamp; models: Model<"openai-responses">[]; catalogAccount: string | null;
 controllers: Map<AbortController, boolean>; catalogRequest: number;
}
/** The user a connection belongs to; null is the owner of a local install. */
type UserId = string | null;
interface BridgeState {
 connections: Map<UserId, ConnectionState>;
 pending: Map<string, Pending>; listeners: Set<(userId: UserId) => void>; counter: number;
}
const key = Symbol.for("lh.chatgpt.bridge");
const unavailable = (): ChatGPTStatus => ({ available: false, pending: false, allowBackgroundUse: true, activeId: null, accounts: [], error: null });
const validStamp = (s: Stamp) => s && [s.epoch, s.authorityRevision, s.revision].every((v) => Number.isSafeInteger(v) && v >= 0);
/** Next dev also uses parent/child IPC. IPC alone is not our desktop
 * transport: require the same launch markers set by Electron startServer.
 * These identify the transport, not a substitute for admission/lease checks. */
function desktopIPCConnected(): boolean {
 return process.env.LH_DESKTOP_SERVER === "1" && (process.env.LH_DESKTOP_API_SECRET?.length ?? 0) >= 64 && typeof process.send === "function" && process.connected === true;
}
function runtimeConnected(): boolean { return desktopIPCConnected() || webSubscriptionsEnabled(); }
function bridge(): BridgeState {
 const global = globalThis as typeof globalThis & { [key]?: BridgeState };
 if (!global[key]) {
  const state: BridgeState = { connections: new Map(), pending: new Map(), listeners: new Set(), counter: 0 };
  global[key] = state;
  const receive = (raw: unknown, userId: UserId) => {
   const m = raw as { channel?: string; kind?: string; id?: string; op?: string; ok?: boolean; value?: unknown; stamp: Stamp; status: ChatGPTStatus; invalidate?: string; error?: string };
   if (m?.channel !== "lh:chatgpt") return;
   const mine = connection(userId);
   if (m.kind === "state" && validStamp(m.stamp) && m.stamp.revision >= mine.stamp.revision) {
    acceptStatus(mine, { ...m.stamp, status: m.status });
    if (m.invalidate === "all") { mine.catalogRequest++; clearCatalog(mine); }
    if (m.invalidate === "all" || m.invalidate === "background") {
     for (const [controller, background] of mine.controllers) if (m.invalidate === "all" || background) controller.abort(m.invalidate === "all" ? "all" : "background");
    }
    for (const listener of state.listeners) listener(userId);
   }
   if (m.id) {
    const call = state.pending.get(m.id);
    if (!call || call.op !== m.op) return;
    clearTimeout(call.timer); state.pending.delete(m.id);
    if (m.ok === true) call.resolve(m.value);
    else call.reject(new Error(m.error ?? "ChatGPT connection failed."));
   }
  };
  process.on("message", (raw: unknown) => { if (desktopIPCConnected()) receive(raw, null); });
  onWebSubscriptionPacket("lh:chatgpt", (packet) => { if (webSubscriptionsEnabled()) receive(packet, eventUserId()); });
  process.on("disconnect", () => {
   if (webSubscriptionsEnabled()) return;
   const mine = connection(null);
   mine.status = unavailable(); clearCatalog(mine); mine.catalogRequest++;
   for (const controller of mine.controllers.keys()) controller.abort("all");
   for (const call of state.pending.values()) { clearTimeout(call.timer); call.reject(new Error("The desktop connection closed.")); }
   state.pending.clear();
   for (const listener of state.listeners) listener(null);
  });
 }
 return global[key];
}
/** One user's connection, by default the active user's. */
function connection(userId: UserId = getActiveUserId()): ConnectionState {
 const { connections } = bridge();
 let state = connections.get(userId);
 if (!state) connections.set(userId, state = { status: unavailable(), stamp: { epoch: 0, authorityRevision: 0, revision: 0 }, models: [], catalogAccount: null, controllers: new Map(), catalogRequest: 0 });
 return state;
}
function clearCatalog(state: ConnectionState) { state.models = []; state.catalogAccount = null; }
function acceptStatus(state: ConnectionState, value: StatusValue) {
 if (!validStamp(value) || value.revision < state.stamp.revision) return;
 if (value.epoch !== state.stamp.epoch || value.authorityRevision !== state.stamp.authorityRevision || value.status.activeId !== state.status.activeId) clearCatalog(state);
 state.status = value.status; state.stamp = { epoch: value.epoch, authorityRevision: value.authorityRevision, revision: value.revision };
}
/** Runtime-only: inherited desktop IPC or direct web owner. Never HTTP leases. */
export function chatGPTRequest<T>(op: "status" | "models" | "lease", fields: Record<string, unknown> = {}): Promise<T> {
 const state = bridge();
 if (webSubscriptionsEnabled()) return webSubscriptionRequest<T>("lh:chatgpt", op, fields);
 if (!desktopIPCConnected()) return Promise.reject(new Error("ChatGPT sign-in is available only in the desktop app with a private server connection."));
 return new Promise<T>((resolve, reject) => {
  const id = `${process.pid}:${++state.counter}`;
  const timer = setTimeout(() => { state.pending.delete(id); reject(new Error("The ChatGPT desktop connection timed out.")); }, 45000);
  state.pending.set(id, { op, resolve: (v) => resolve(v as T), reject, timer });
  process.send!({ ...fields, channel: "lh:chatgpt", id, op }, (error) => {
   if (error) { clearTimeout(timer); state.pending.delete(id); reject(new Error("The ChatGPT desktop connection closed.")); }
  });
 });
}
export const DEFAULT_CHATGPT_MODELS: Model<"openai-responses">[] = [
	{ id: "gpt-6.1-sol", name: "GPT 6.1 Sol", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "gpt-6-sol", name: "GPT 6 Sol", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "gpt-6-astra", name: "GPT 6 Astra", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "gpt-6-luna", name: "GPT 6 Luna", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: false, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "gpt-5.6-terra", name: "GPT 5.6 Terra", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "gpt-5.6-sol", name: "GPT 5.6 Sol", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "gpt-5.6-luna", name: "GPT 5.6 Luna", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: false, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 256000, maxTokens: 32768 },
	{ id: "chatgpt-4o", name: "ChatGPT 4o", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: false, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
	{ id: "chatgpt-4o-mini", name: "ChatGPT 4o mini", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: false, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
	{ id: "chatgpt-4o-latest", name: "ChatGPT 4o Latest", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: false, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
	{ id: "o1", name: "o1", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
	{ id: "o3-mini", name: "o3-mini", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
	{ id: "o1-mini", name: "o1-mini", provider: "chatgpt", api: "openai-responses", baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 16384 },
];

export function chatGPTStatus(): ChatGPTStatus { return connection().status; }
export function chatGPTConnected(): boolean {
	const userKeys = getActiveUserKeys();
	if (userKeys !== null) {
		const raw = userKeys["__chatgpt_credentials"];
		if (!raw) return false;
		try {
			const parsed = JSON.parse(raw);
			return parsed.registrations?.some((r: any) => r.id === parsed.activeId && r.tokens && !r.reconnectRequired) ?? false;
		} catch { return false; }
	}
	const s = chatGPTStatus();
	return runtimeConnected() && s.available && s.accounts.some((a) => a.id === s.activeId && a.connected && a.planEnabled === true);
}
export function chatGPTBackgroundAllowed(): boolean {
	const userKeys = getActiveUserKeys();
	if (userKeys !== null) return chatGPTConnected();
	const s = chatGPTStatus();
	return chatGPTConnected() && s.allowBackgroundUse === true;
}
export function onChatGPTChange(listener: (userId: UserId) => void): () => void { bridge().listeners.add(listener); return () => { bridge().listeners.delete(listener); }; }
export function chatGPTModels(): Model<"openai-responses">[] {
	const live = connection().models.filter((m) => !isFakeModel(m.id, m.name));
	if (live.length > 0) return live;
	if (chatGPTConnected()) return DEFAULT_CHATGPT_MODELS.filter((m) => !isFakeModel(m.id, m.name));
	return [];
}
export function chatGPTModel(id: string): Model<"openai-responses"> | undefined { return chatGPTModels().find((m) => m.id === id); }
export function chatGPTScope(selectedModelId: string): AdmissionScope {
	const userKeys = getActiveUserKeys();
	if (userKeys !== null) {
		const raw = userKeys["__chatgpt_credentials"];
		if (!raw || !chatGPTModel(selectedModelId)) throw new Error("ChatGPT account model catalog is unavailable");
		try {
			const parsed = JSON.parse(raw);
			const active = parsed.registrations?.find((r: any) => r.id === parsed.activeId);
			if (active) {
				return { accountId: active.id, epoch: 1, authorityRevision: 1, selectedModelId };
			}
		} catch {}
		throw new Error("ChatGPT account model catalog is unavailable");
	}
	const state = connection();
	if (!chatGPTConnected() || !state.catalogAccount || state.catalogAccount !== state.status.activeId || !chatGPTModel(selectedModelId)) throw new Error("ChatGPT account model catalog is unavailable");
	return { accountId: state.catalogAccount, epoch: state.stamp.epoch, authorityRevision: state.stamp.authorityRevision, selectedModelId };
}
export function chatGPTScopeCurrent(scope: AdmissionScope): boolean {
	const userKeys = getActiveUserKeys();
	if (userKeys !== null) {
		return chatGPTConnected() && !!chatGPTModel(scope.selectedModelId);
	}
	const s = connection();
	return runtimeConnected() && chatGPTConnected() && scope.accountId === s.catalogAccount && scope.accountId === s.status.activeId && scope.epoch === s.stamp.epoch && scope.authorityRevision === s.stamp.authorityRevision && !!chatGPTModel(scope.selectedModelId);
}
export async function chatGPTLease(scope: AdmissionScope, background: boolean): Promise<LeaseValue> {
	if (!chatGPTScopeCurrent(scope)) throw new Error("ChatGPT catalog authority changed");
	const userKeys = getActiveUserKeys();
	if (userKeys !== null) {
		const raw = userKeys["__chatgpt_credentials"];
		if (!raw) throw new Error("ChatGPT credentials missing");
		const parsed = JSON.parse(raw);
		const active = parsed.registrations?.find((r: any) => r.id === parsed.activeId && r.tokens);
		if (!active?.tokens?.accessToken) throw new Error("ChatGPT access token missing");
		return {
			accessToken: active.tokens.accessToken,
			accountId: active.id,
			epoch: 1,
			authorityRevision: 1,
			revision: 1,
		};
	}
	const value = await chatGPTRequest<LeaseValue>("lease", { background, expectedAccountId: scope.accountId, expectedAuthorityRevision: scope.authorityRevision, selectedModelId: scope.selectedModelId });
	if (!validStamp(value) || !chatGPTScopeCurrent(scope) || value.epoch !== scope.epoch || value.authorityRevision !== scope.authorityRevision || value.accountId !== scope.accountId || typeof value.accessToken !== "string" || !value.accessToken || value.accessToken.startsWith("sk-")) throw new Error("ChatGPT lease is stale");
	return value;
}
/** Safe status confirmation can establish consent-only denial, never parse error text. */
export async function chatGPTDenial(scope: AdmissionScope | undefined, controller: AbortController, callerAborted: boolean, background: boolean): Promise<NoDispatchKind> {
 if (callerAborted || controller.signal.reason === "all") return "all";
 if (!scope || !chatGPTScopeCurrent(scope)) return "other";
 if (controller.signal.reason === "background") return "background";
 if (!background) return "other";
 try { const value = await chatGPTRequest<StatusValue>("status"); acceptStatus(connection(), value); }
 catch { return "other"; }
 if (controller.signal.reason === "all" || !chatGPTScopeCurrent(scope)) return "all";
 return !chatGPTBackgroundAllowed() ? "background" : "other";
}
/** Preserve account order; unknown capabilities/windows are never fabricated. */
export async function refreshChatGPTModels(supported: Model<"openai-responses">[]): Promise<void> {
 const state = connection();
 if (!runtimeConnected()) { clearCatalog(state); return; }
 const sequence = ++state.catalogRequest;
 try {
  const value = await chatGPTRequest<ModelsValue>("models");
  if (sequence !== state.catalogRequest || !validStamp(value)) return;
  acceptStatus(state, value);
  if (value.epoch !== state.stamp.epoch || value.authorityRevision !== state.stamp.authorityRevision || value.accountId !== state.status.activeId || !chatGPTConnected()) return;
  state.catalogAccount = value.accountId;
  state.models = value.models.filter((entry) => !isFakeModel(entry.id, entry.name)).map((entry) => {
   const known = supported.find((m) => m.id === entry.id && m.api === "openai-responses");
   if (known) {
    return { ...known, provider: "chatgpt", name: entry.name, headers: undefined, samplingParams: undefined, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
   }
   return {
    id: entry.id,
    name: entry.name || entry.id,
    provider: "chatgpt",
    api: "openai-responses",
    reasoning: entry.id.toLowerCase().includes("o1") || entry.id.toLowerCase().includes("o3") || entry.id.toLowerCase().includes("reason"),
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 16384,
   } as Model<"openai-responses">;
  });
 } catch { if (sequence === state.catalogRequest) clearCatalog(state); }
}
export function chatGPTAbortController(background = true): { controller: AbortController; release: () => void } {
 const state = connection(); const controller = new AbortController(); state.controllers.set(controller, background);
 return { controller, release: () => { state.controllers.delete(controller); } };
}
