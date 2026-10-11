import { NextResponse } from "next/server";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { checkSyncGate, liveSyncSupported, planAccessSync } from "@/features/smart-access/sync-service";

/**
 * Manual "Sync records" for the caller's own gym. Verifies role, Smart Access
 * entitlement, admin activation and configuration, then computes which
 * mapped members should be allowed or blocked. Live device commands are NOT
 * available yet (see features/smart-access/provider.ts), so this answers 501
 * with the plan and records no job: a job is only written for work that was
 * actually attempted. Nothing is ever deleted from a device.
 */
async function handlePOST() {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const gate = await checkSyncGate(supabase, ctx);
  if (!gate.ok) return NextResponse.json({ status: "unavailable", reason: gate.reason }, { status: gate.status });
  const plan = await planAccessSync(supabase, ctx);
  const summary = { members: plan.members, mapped: plan.entries.length, unmapped: plan.unmapped, allow: plan.allow, block: plan.block };
  const reason = liveSyncSupported(gate.provider) ? "not_implemented" : "device_commands_not_verified";
  return NextResponse.json({ status: "unavailable", reason, plan: summary }, { status: 501 });
}

export const POST = withApiMonitoring(handlePOST);
