import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/core/config/public";
import type { Database } from "@/core/db/database.types";
import { PLATFORM_GYM_ID, isUuid } from "@/features/visitor-tracking/constants";
import { getVisitorStats } from "@/features/visitor-tracking/stats";

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * GET /api/admin/visitors?gymId=&from=YYYY-MM-DD&to=YYYY-MM-DD&timezone=
 * Same auth shape as the other admin routes: the platform admin's bearer token
 * is used as the caller, and visitor_stats() itself refuses anyone who is not
 * a platform admin. Defaults: the platform id, today, Asia/Kolkata.
 */
export async function GET(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Sign in to the admin panel first." }, 401);

  const params = new URL(request.url).searchParams;
  const gymId = params.get("gymId") ?? PLATFORM_GYM_ID;
  if (!isUuid(gymId)) return reply({ error: "Invalid gym id." }, 400);

  const actor = createClient<Database>(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error: authError } = await actor.auth.getUser(token);
  if (authError || !user) return reply({ error: "Your admin session has expired." }, 401);

  try {
    const stats = await getVisitorStats(actor, {
      gymId,
      fromDate: params.get("from") ?? undefined,
      toDate: params.get("to") ?? undefined,
      timezone: params.get("timezone") ?? undefined,
    });
    return reply(stats);
  } catch (error) {
    if ((error as { code?: string })?.code === "42501") return reply({ error: "Platform admins only." }, 403);
    const message = error instanceof Error ? error.message : "";
    // Input mistakes are ours to name; anything else stays generic.
    if (message === "Unknown timezone." || message === "Dates must be YYYY-MM-DD.") return reply({ error: message }, 400);
    return reply({ error: "Couldn't load visitor stats." }, 500);
  }
}
