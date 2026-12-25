import { randomUUID } from "node:crypto";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { STUDY_PDF_BUCKET, STUDY_PDF_LIMIT } from "@/lib/study-pdf";

export async function POST(request: Request) {
	const client = await createClient();
	if (!client) return Response.json({ available: false });
	const { data: { user } } = await client.auth.getUser();
	if (!user) return Response.json({ error: "Sign in to attach a PDF." }, { status: 401 });
	const body = await request.json().catch(() => null);
	if (!Number.isSafeInteger(body?.size) || body.size < 1 || body.size > STUDY_PDF_LIMIT)
		return Response.json({ error: "Choose a PDF up to 50 MB." }, { status: 400 });
	const admin = createAdminClient();
	if (!admin) return Response.json({ error: "PDF storage is unavailable." }, { status: 503 });
	const id = randomUUID();
	const { data, error } = await admin.storage.from(STUDY_PDF_BUCKET).createSignedUploadUrl(`${user.id}/${id}.pdf`);
	if (error) return Response.json({ error: "Could not start PDF upload." }, { status: 503 });
	return Response.json({ available: true, id, url: data.signedUrl }, { headers: { "Cache-Control": "no-store" } });
}
