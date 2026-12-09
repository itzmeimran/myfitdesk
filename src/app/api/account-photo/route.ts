import { z } from "zod";
import { createClient } from "@/core/db/server-client";

export async function GET(request: Request) {
  const revision = z.uuid().safeParse(new URL(request.url).searchParams.get("v"));
  if (!revision.success) return new Response(null, { status: 400 });
  const client = await createClient();
  const { data: claims } = await client.auth.getClaims();
  if (!claims?.claims.sub) return new Response(null, { status: 401 });
  const { data, error } = await client.from("account_profile_photos").select("photo")
    .eq("user_id", claims.claims.sub).eq("revision", revision.data).maybeSingle();
  if (error || !data) return new Response(null, { status: error ? 500 : 404 });
  return new Response(Uint8Array.from(Buffer.from(data.photo.slice(2), "hex")), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
