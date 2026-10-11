import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { checkSyncGate, liveSyncSupported, planAccessSync } from "@/features/smart-access/sync-service";

/** Single-member variant of POST /api/integrations/essl/sync. The member is
 * looked up through the caller's own RLS-scoped client, so a member of
 * another gym, or of a branch the caller cannot see, is simply not found. */
async function handlePOST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = z.object({ memberId: z.string().uuid() }).safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "memberId is required" }, { status: 400 });
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const gate = await checkSyncGate(supabase, ctx);
  if (!gate.ok) return NextResponse.json({ status: "unavailable", reason: gate.reason }, { status: gate.status });
  const plan = await planAccessSync(supabase, ctx, parsed.data.memberId);
  if (plan.members === 0) return NextResponse.json({ error: "Member not found" }, { status: 404 });
  const entry = plan.entries[0] ?? null;
  const reason = liveSyncSupported(gate.provider) ? "not_implemented" : "device_commands_not_verified";
  return NextResponse.json(
    { status: "unavailable", reason, plan: { mapped: Boolean(entry), access: entry?.access ?? null } },
    { status: 501 },
  );
}

export const POST = withApiMonitoring(handlePOST);
