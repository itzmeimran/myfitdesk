import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getMemberAvatarUrl } from "@/core/storage/avatar-storage";

// A cached directory row can outlive its private photo URL. Resolve that
// one member's current photo under RLS without reloading the directory.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const ids = z.object({ branch: z.uuid(), member: z.uuid() }).safeParse(Object.fromEntries(params));
  if (!ids.success) return new Response(null, { status: 400 });
  const { branch, member } = ids.data;
  const ctx = await getSessionContext(branch);
  if (ctx.currentBranch?.id !== branch) return new Response(null, { status: 403 });
  const client = await createClient();
  const { data, error } = await client.from("members").select("avatar_path,avatar_url")
    .eq("organization_id", ctx.organization.id).eq("branch_id", branch).eq("id", member).maybeSingle();
  if (error || !data) return new Response(null, { status: 404 });
  const url = await getMemberAvatarUrl(client, ctx.organization.id, data.avatar_path ?? data.avatar_url);
  if (!url) return new Response(null, { status: 404 });
  return new Response(null, { status: 307, headers: { Location: url, "Cache-Control": "private, no-store" } });
}
