import { pluginTransport } from "@/src/server";
import { createClient } from "@/lib/supabase/server";
import { pluginCallRefusal } from "@/lib/supabase/plugin-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
	const client = await createClient();
	const refusal = client && await pluginCallRefusal(client, await request.clone().json().catch(() => null));
	return refusal || pluginTransport.call((await context.params).id, request);
}
