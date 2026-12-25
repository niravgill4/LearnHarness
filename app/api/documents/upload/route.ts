import { randomUUID } from "node:crypto";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { STUDY_PDF_BUCKET, STUDY_PDF_ID, STUDY_PDF_LIMIT } from "@/lib/study-pdf";
import { DAILY_REACHED, STORAGE_FULL, UPLOADS_PENDING, abandonPermit, reservePermit, takeDailySlot } from "@/lib/upload-limits";

export async function POST(request: Request) {
	const client = await createClient();
	if (!client) return Response.json({ available: false });
	const { data: { user } } = await client.auth.getUser();
	if (!user) return Response.json({ error: "Sign in to attach a PDF." }, { status: 401 });
	const body = await request.json().catch(() => null);
	if (typeof body?.release === "string") {
		const admin = createAdminClient();
		if (admin && STUDY_PDF_ID.test(body.release))
			await abandonPermit(admin, user.id, "pdf", body.release).catch(() => console.warn("Upload release failed"));
		return Response.json({});
	}
	if (!Number.isSafeInteger(body?.size) || body.size < 1 || body.size > STUDY_PDF_LIMIT)
		return Response.json({ error: "Choose a PDF up to 50 MB." }, { status: 400 });
	const admin = createAdminClient();
	if (!admin) return Response.json({ error: "PDF storage is unavailable." }, { status: 503 });
	const id = randomUUID();
	let permit;
	try {
		permit = await reservePermit(admin, user.id, "pdf", id, body.size);
		if (permit.state !== "reserved")
			return Response.json({ error: permit.state === "full" ? STORAGE_FULL : UPLOADS_PENDING }, { status: 413 });
		if (!await takeDailySlot(admin, user.id, "upload")) {
			await permit.cancel();
			return Response.json({ error: DAILY_REACHED }, { status: 429 });
		}
	} catch {
		return Response.json({ error: "Could not start PDF upload." }, { status: 503 });
	}
	const { data, error } = await admin.storage.from(STUDY_PDF_BUCKET).createSignedUploadUrl(`${user.id}/${id}.pdf`);
	if (error) {
		await permit.cancel();
		return Response.json({ error: "Could not start PDF upload." }, { status: 503 });
	}
	return Response.json({ available: true, id, url: data.signedUrl }, { headers: { "Cache-Control": "no-store" } });
}
