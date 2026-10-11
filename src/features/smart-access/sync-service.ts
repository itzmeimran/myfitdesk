import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { SessionContext } from "@/core/auth/get-session-context";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { getProviderAdapter } from "./provider";
import { getSmartAccessState } from "./queries";
import { buildSyncPlan, type SyncPlan } from "./sync-plan";

type Client = SupabaseClient<Database>;

export type SyncGate =
  | { ok: true; integrationId: string; provider: string }
  | { ok: false; status: number; reason: "forbidden" | "not_entitled" | "not_activated" | "not_configured" };

/** Every gate a sync request must pass, server-side, in order: role, plan
 * entitlement, admin activation, integration configuration. The organization
 * is always the caller's own session org, never a client-supplied id. */
export async function checkSyncGate(client: Client, ctx: SessionContext): Promise<SyncGate> {
  if (ctx.role !== "owner") return { ok: false, status: 403, reason: "forbidden" };
  const state = await getSmartAccessState(client, ctx.organization.id);
  if (!state.entitled) return { ok: false, status: 403, reason: "not_entitled" };
  if (!state.integration) return { ok: false, status: 409, reason: "not_configured" };
  if (!state.active) return { ok: false, status: 409, reason: "not_activated" };
  return { ok: true, integrationId: state.integration.id, provider: "essl" };
}

const PAGE = 1000;

type TermRow = { status: string; start_date: string; end_date: string; deleted_at: string | null };

/** Who should be allowed or blocked, from membership records (RLS-scoped to
 * what the caller can see). Pure planning: nothing is sent anywhere. */
export async function planAccessSync(client: Client, ctx: SessionContext, memberId?: string): Promise<SyncPlan> {
  const ids: string[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = client
      .from("members")
      .select("id")
      .eq("organization_id", ctx.organization.id)
      .is("deleted_at", null)
      .order("id")
      .range(from, from + PAGE - 1);
    if (memberId) query = query.eq("id", memberId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    ids.push(...(data ?? []).map((m) => m.id));
    if (!data || data.length < PAGE) break;
  }

  const enrollments = new Map<string, string>();
  const terms = new Map<string, TermRow[]>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const [e, t] = await Promise.all([
      client.from("member_biometric_enrollments").select("member_id, essl_enrollment_id").in("member_id", chunk),
      client.from("member_subscriptions").select("member_id, status, start_date, end_date, deleted_at").in("member_id", chunk),
    ]);
    if (e.error) throw new Error(e.error.message);
    if (t.error) throw new Error(t.error.message);
    for (const row of e.data ?? []) enrollments.set(row.member_id, row.essl_enrollment_id);
    for (const row of t.data ?? []) {
      const list = terms.get(row.member_id) ?? [];
      list.push(row);
      terms.set(row.member_id, list);
    }
  }

  const timeZone = ctx.currentBranch?.timezone ?? ctx.organization.default_timezone;
  return buildSyncPlan(
    ids.map((id) => ({ memberId: id, enrollmentId: enrollments.get(id) ?? null, terms: terms.get(id) ?? [] })),
    todayIsoInTimeZone(timeZone),
  );
}

/** Whether the provider can execute a plan. False for eSSL today. */
export function liveSyncSupported(provider: string): boolean {
  return getProviderAdapter(provider)?.capabilities.liveAccessSync === true;
}
