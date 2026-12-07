import { listScope } from "@/features/dashboard/list-revision";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";
import { getMemberAvatarUrls } from "@/core/storage/avatar-storage";
import { attachExpiryEvidence } from "@/features/expiry-watch/board";
import type { ExpiryWatchMember } from "@/features/expiry-watch/queries";
import { expirySections } from "@/features/expiry-watch/sections";

const query = z.object({
  branch: z.uuid(), section: z.enum(["today", "expired", "upcoming"]),
  search: z.string().max(100), sort: z.enum(["latest", "oldest"]),
  page: z.coerce.number().int().min(1).max(2147483647), focus: z.uuid().optional(),
});

type DatabaseRow = Omit<ExpiryWatchMember, "avatarUrl"> & { avatarSource: string | null };

export async function GET(request: Request) {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { branch, section, search, sort, page, focus } = parsed.data;
  const ctx = await getSessionContext(branch);
  if (ctx.role === "trainer" || ctx.currentBranch?.id !== branch) return new Response(null, { status: 403 });
  const scope = request.headers.get("x-list-scope");
  if (scope && scope !== encodeURIComponent(listScope(ctx))) return new Response(null, { status: 403 });
  const timezone = ctx.currentBranch.timezone;
  const today = todayIsoInTimeZone(timezone);
  const window = expirySections.find((item) => item.id === section)!;
  const org = ctx.organization.id;
  const result = await withTransientRetry(await createClient(), async (client) => {
    const { data, error } = await client.rpc("expiry_watch_page", {
      p_org: org, p_branch: branch, p_today: today,
      p_from: addDaysIso(today, window.from), p_to: addDaysIso(today, window.to),
      p_search: search.trim(), p_latest: sort === "latest", p_page: page, p_focus: focus,
    });
    if (error) throw error;
    const slice = data as unknown as { total: number; page: number; rows: DatabaseRow[] };
    const [avatars, rows] = await Promise.all([
      getMemberAvatarUrls(client, org, slice.rows.map((row) => row.avatarSource)),
      attachExpiryEvidence(client, org, timezone, slice.rows.map((row) => ({
        memberId: row.memberId, subscriptionId: row.subscriptionId, name: row.name, phone: row.phone,
        planName: row.planName, endDate: row.endDate, daysFromToday: row.daysFromToday, avatarUrl: null,
      })), today),
    ]);
    return { page: slice.page, total: slice.total, rows: rows.map((row, i) => ({ ...row, avatarUrl: avatars[i] })) };
  }, "expiry-watch/page");
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
