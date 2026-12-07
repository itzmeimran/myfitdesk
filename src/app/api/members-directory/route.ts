import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { listScope } from "@/features/dashboard/list-revision";
import { loadDirectory } from "@/features/members/load-directory";

export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  if (!z.uuid().safeParse(params.branch).success) return new Response(null, { status: 400 });
  const ctx = await getSessionContext(params.branch);
  if (ctx.currentBranch?.id !== params.branch || request.headers.get("x-list-scope") !== encodeURIComponent(listScope(ctx))) {
    return new Response(null, { status: 403 });
  }
  return Response.json(await loadDirectory(ctx, params), { headers: { "Cache-Control": "private, no-store" } });
}
