import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { POWERPOINT_BUCKET, POWERPOINT_LIMIT } from "@/lib/office-attachment";
import { claimPowerPoint, finishedPowerPoint, rejectPowerPoint, renderClaimedPowerPoint } from "@/lib/powerpoint-job";
import { STUDY_PDF_ID } from "@/lib/study-pdf";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { DAILY_REACHED, STORAGE_FULL, UPLOADS_PENDING, abandonPermit, lockAccount, reservePermit, takeConverter, takeDailySlot, withinStorage } from "@/lib/upload-limits";

export const runtime = "nodejs";
export const maxDuration = 300;

function json(data: object, status = 200) {
	return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
	const client = await createClient();
	if (!client) return json({ available: false });
	const { data: { user } } = await client.auth.getUser();
	if (!user) return json({ error: "Sign in to attach PowerPoint slides." }, 401);
	const admin = createAdminClient();
	if (!admin) return json({ error: "PowerPoint storage is unavailable." }, 503);

	const body = await request.json().catch(() => null);
	if (!body || typeof body !== "object") return json({ error: "Invalid PowerPoint request." }, 400);
	try {
		if ("release" in body) {
			if (typeof body.release === "string" && STUDY_PDF_ID.test(body.release)) await abandonPermit(admin, user.id, "pptx", body.release);
			return json({});
		}
		if ("id" in body) {
			if (typeof body.id !== "string" || !STUDY_PDF_ID.test(body.id))
				return json({ error: "Invalid PowerPoint upload." }, 400);
			const id: string = body.id;
			// A busy server or account answers "processing" without claiming the deck.
			const waiting = async () => {
				const result = await finishedPowerPoint(admin, user.id, id);
				return result ? json(result, result.error ? 422 : 200) : json({ status: "processing" }, 202);
			};
			const release = takeConverter();
			if (!release) return waiting();
			let unlock: (() => Promise<void>) | null = null;
			let handedOff = false;
			try {
				unlock = await lockAccount(admin, user.id);
				if (!unlock) return await waiting();
				const state = await claimPowerPoint(admin, user.id, id);
				if (state.kind === "missing") return json({ error: "PowerPoint upload not found. Attach it again." }, 404);
				if (state.kind === "finished") return json(state.result, state.result.error ? 422 : 200);
				if (state.kind === "claimed") {
					const refusal = !await withinStorage(admin, user.id) ? STORAGE_FULL
						: !await takeDailySlot(admin, user.id, "conversion") ? DAILY_REACHED : null;
					if (refusal) {
						await rejectPowerPoint(admin, user.id, id, refusal);
						return json({ error: refusal }, 422);
					}
					const finished = unlock;
					after(async () => {
						try { await renderClaimedPowerPoint(admin, user.id, id); }
						finally { await finished(); release(); }
					});
					handedOff = true;
				}
				return json({ status: "processing" }, 202);
			} finally {
				if (!handedOff) { await unlock?.(); release(); }
			}
		}

		if (!Number.isSafeInteger(body.size) || body.size < 1 || body.size > POWERPOINT_LIMIT)
			return json({ error: "Choose a PowerPoint up to 50 MB." }, 400);
		const id = randomUUID();
		const permit = await reservePermit(admin, user.id, "pptx", id, body.size);
		if (permit.state !== "reserved") return json({ error: permit.state === "full" ? STORAGE_FULL : UPLOADS_PENDING }, 413);
		if (!await takeDailySlot(admin, user.id, "upload")) {
			await permit.cancel();
			return json({ error: DAILY_REACHED }, 429);
		}
		const { data, error } = await admin.storage.from(POWERPOINT_BUCKET).createSignedUploadUrl(`${user.id}/${id}.pptx`);
		if (error) {
			await permit.cancel();
			throw error;
		}
		return json({ available: true, id, url: data.signedUrl });
	} catch (error) {
		console.error("PowerPoint upload or status unavailable", error instanceof Error ? error.name : "Unknown");
		return json({ error: "PowerPoint processing is temporarily unavailable. Try again." }, 503);
	}
}
