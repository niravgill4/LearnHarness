import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { POWERPOINT_BUCKET, POWERPOINT_LIMIT } from "@/lib/office-attachment";
import { claimPowerPoint, renderClaimedPowerPoint } from "@/lib/powerpoint-job";
import { STUDY_PDF_ID } from "@/lib/study-pdf";
import { createAdminClient, createClient } from "@/lib/supabase/server";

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
		if ("id" in body) {
			if (typeof body.id !== "string" || !STUDY_PDF_ID.test(body.id))
				return json({ error: "Invalid PowerPoint upload." }, 400);
			const id: string = body.id;
			const state = await claimPowerPoint(admin, user.id, id);
			if (state.kind === "missing") return json({ error: "PowerPoint upload not found. Attach it again." }, 404);
			if (state.kind === "finished") return json(state.result, state.result.error ? 422 : 200);
			if (state.kind === "claimed") after(() => renderClaimedPowerPoint(admin, user.id, id));
			return json({ status: "processing" }, 202);
		}

		if (!Number.isSafeInteger(body.size) || body.size < 1 || body.size > POWERPOINT_LIMIT)
			return json({ error: "Choose a PowerPoint up to 50 MB." }, 400);
		const id = randomUUID();
		const { data, error } = await admin.storage.from(POWERPOINT_BUCKET).createSignedUploadUrl(`${user.id}/${id}.pptx`);
		if (error) throw error;
		return json({ available: true, id, url: data.signedUrl });
	} catch (error) {
		console.error("PowerPoint upload or status unavailable", error instanceof Error ? error.name : "Unknown");
		return json({ error: "PowerPoint processing is temporarily unavailable. Try again." }, 503);
	}
}
