import { AsyncLocalStorage } from "node:async_hooks";
import type { GraphStore } from "./ports.ts";
import type { UserSettings } from "./settings.ts";

export interface UserAuthContext {
	userId: string;
	keys: Record<string, string>;
	settings?: UserSettings;
	graphStore?: GraphStore;
	/** Persist account-scoped graph mutations at durable checkpoints. */
	flushGraph?: () => Promise<void>;
}

interface AccountGlobal {
	__lhUserAuth?: AsyncLocalStorage<UserAuthContext | null>;
	__lhEventAccountStorage?: AsyncLocalStorage<string>;
	__lhEventAccount?: () => string | null;
}
// globalThis-backed like the event bus: separately compiled Next entries must
// see one context, or an event would lose its account.
const shared = globalThis as typeof globalThis & AccountGlobal;

export const userAuthStorage = (shared.__lhUserAuth ??= new AsyncLocalStorage<UserAuthContext | null>());
const eventAccountStorage = (shared.__lhEventAccountStorage ??= new AsyncLocalStorage<string>());

/** Mark events emitted by `task` as this account's, without giving it the
 * account's keys or graph as userAuthStorage does. */
export function emitForAccount<T>(userId: string | null | undefined, task: () => T): T {
	return userId ? eventAccountStorage.run(userId, task) : task();
}
/** The account an event being emitted now belongs to. */
export function eventUserId(): string | null {
	return eventAccountStorage.getStore() ?? userAuthStorage.getStore()?.userId ?? null;
}
shared.__lhEventAccount = eventUserId;

export function getActiveUserKeys(): Record<string, string> | null {
	return userAuthStorage.getStore()?.keys ?? null;
}

export function getActiveUserId(): string | null {
	return userAuthStorage.getStore()?.userId ?? null;
}

export function getActiveUserSettings(): UserSettings | null {
	return userAuthStorage.getStore()?.settings ?? null;
}
