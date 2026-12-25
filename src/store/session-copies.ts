/** Whose session copies are on a shared server's disk. In cloud mode the
 * database holds the sessions and data/chats is only a cache keyed by session
 * ID, so a copy can outlive its session or its account. */
import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { removeLeftoverTemps } from "./atomic-write.ts";
import { jobStore } from "./jobs.ts";

const copyFile = (chatId: string) => path.join(/* turbopackIgnore: true */ PATHS.chats, `${chatId}.json`);

/** undefined: no copy. null: a copy that names no owner or can't be read. */
function copyOwner(chatId: string): string | null | undefined {
	let text: string;
	try { text = fs.readFileSync(/* turbopackIgnore: true */ copyFile(chatId), "utf-8"); }
	catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : null; }
	try {
		const owner = (JSON.parse(text) as { accountId?: unknown } | null)?.accountId;
		return typeof owner === "string" ? owner : null;
	} catch { return null; }
}

/** Remove one session's cached record and jobs. The database is not touched. */
export function removeSessionCopy(chatId: string): void {
	jobStore.deleteJobsForChat(chatId);
	fs.rmSync(copyFile(chatId), { force: true });
	removeLeftoverTemps(copyFile(chatId));
}

/** Call only once `userId` is known to own the session: a copy left by anyone
 * else is dropped, to be restored from the database. False if it couldn't be. */
export function dropForeignSessionCopy(chatId: string, userId: string): boolean {
	if (!/^[A-Za-z0-9_-]+$/.test(chatId)) return true; // never a file name here
	const owner = copyOwner(chatId);
	if (owner === undefined || owner === userId) return true;
	try { removeSessionCopy(chatId); return true; }
	catch (error) { console.error(`[session-copies] could not drop the copy of ${chatId}:`, error); return false; }
}

/** The account's sessions with a copy on this server. */
export function accountSessionCopies(userId: string): string[] {
	let names: string[];
	try { names = fs.readdirSync(/* turbopackIgnore: true */ PATHS.chats); }
	catch { return []; }
	return names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).filter((id) => copyOwner(id) === userId);
}
