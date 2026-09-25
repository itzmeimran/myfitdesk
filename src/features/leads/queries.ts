import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type LeadRow = Database["public"]["Tables"]["leads"]["Row"];
export type LeadStatus = LeadRow["status"];
export type LeadSource = LeadRow["source"];
export type LeadActivityRow = Database["public"]["Tables"]["lead_activities"]["Row"];

export async function listLeads(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<LeadRow[]> {
  const { data, error } = await supabase
    .from("leads")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) throw new Error(`Failed to load leads: ${error.message}`);
  return data ?? [];
}

/**
 * How many leads are due a follow-up on or before today — the count behind
 * Overview's alert strip.
 *
 * `follow_up_date` has been captured, edited and displayed since migration
 * 0058, and that migration also created `leads_followup_idx` —
 * `(organization_id, branch_id, follow_up_date) where follow_up_date is not
 * null and status not in ('converted','lost')` — for precisely this query.
 * Nothing had ever issued it, so the index did no work and a follow-up a
 * staff member set was only ever found by scrolling the Leads list.
 *
 * The filters below match that index's own predicate exactly, so it is used
 * rather than merely available: a converted lead is already a member and a
 * lost one has been given up on, so neither is owed a call. A follow-up
 * already marked complete (`follow_up_completed_at`, migration 0080) is
 * excluded too — completing it is the whole point of the workflow this
 * count exists to drive.
 *
 * Overdue counts as due. A follow-up someone missed on Friday is more
 * urgent on Monday, not less, and silently dropping it is how it stays
 * missed — which is exactly what an `eq(today)` filter would have done.
 */
export async function countLeadFollowUpsDue(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  todayIso: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .not("follow_up_date", "is", null)
    .lte("follow_up_date", todayIso)
    .is("follow_up_completed_at", null)
    .not("status", "in", "(converted,lost)");

  // Migration 0058/0080 may not be applied, or this role may not read leads
  // at all — either way there is nothing to alert about, and an alert strip
  // is never a reason to take Overview down.
  if (error) return 0;
  return count ?? 0;
}

export async function getLead(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  leadId: string,
): Promise<LeadRow | null> {
  const { data, error } = await supabase
    .from("leads")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("id", leadId)
    .maybeSingle();

  if (error) throw new Error(`Failed to load this lead: ${error.message}`);
  return data;
}

/** Newest first — same convention `/dashboard/audit-log` already
 * established for a per-record activity feed. */
export async function listLeadActivities(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  leadId: string,
): Promise<LeadActivityRow[]> {
  const { data, error } = await supabase
    .from("lead_activities")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) throw new Error(`Failed to load this lead's activity: ${error.message}`);
  return data ?? [];
}

export type LeadDuplicateMatch = {
  kind: "lead" | "member";
  id: string;
  label: string;
  status?: LeadStatus;
};

/**
 * Phase 8's duplicate check: before a lead is created, look for the same
 * phone or email already on an active/converted lead, or an existing
 * member. A `'lost'` lead is deliberately excluded — re-approaching someone
 * who was previously given up on is a legitimate new attempt, not a
 * duplicate. Members are checked first (a person already paying is a more
 * significant match than a pipeline entry).
 *
 * Runs the same handful of indexed lookups the server action itself calls
 * before every insert, so this can't be skipped by going around the
 * frontend — see `createLead` in actions.ts.
 */
export async function findLeadDuplicate(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  params: { phoneE164: string | null; email: string | null; excludeLeadId?: string },
): Promise<LeadDuplicateMatch | null> {
  const { phoneE164, email, excludeLeadId } = params;
  if (!phoneE164 && !email) return null;

  if (phoneE164) {
    const { data } = await supabase
      .from("members")
      .select("id, first_name, last_name")
      .eq("organization_id", organizationId)
      .eq("phone_e164", phoneE164)
      .is("deleted_at", null)
      .limit(1);
    const match = data?.[0];
    if (match) return { kind: "member", id: match.id, label: `${match.first_name} ${match.last_name ?? ""}`.trim() };
  }
  if (email) {
    const { data } = await supabase
      .from("members")
      .select("id, first_name, last_name")
      .eq("organization_id", organizationId)
      .eq("email", email)
      .is("deleted_at", null)
      .limit(1);
    const match = data?.[0];
    if (match) return { kind: "member", id: match.id, label: `${match.first_name} ${match.last_name ?? ""}`.trim() };
  }

  if (phoneE164) {
    let query = supabase
      .from("leads")
      .select("id, name, status")
      .eq("organization_id", organizationId)
      .eq("phone_e164", phoneE164)
      .neq("status", "lost");
    if (excludeLeadId) query = query.neq("id", excludeLeadId);
    const { data } = await query.limit(1);
    const match = data?.[0];
    if (match) return { kind: "lead", id: match.id, label: match.name, status: match.status };
  }
  if (email) {
    let query = supabase
      .from("leads")
      .select("id, name, status")
      .eq("organization_id", organizationId)
      .eq("email", email)
      .neq("status", "lost");
    if (excludeLeadId) query = query.neq("id", excludeLeadId);
    const { data } = await query.limit(1);
    const match = data?.[0];
    if (match) return { kind: "lead", id: match.id, label: match.name, status: match.status };
  }

  return null;
}

/** How many leads have never been contacted yet — a real, distinct action
 * item from `countLeadFollowUpsDue` (which only counts a *scheduled*
 * follow-up date). A lead sitting at `status='new'` has no follow-up date
 * to trigger that count at all, so without this it could go untouched
 * indefinitely with nothing on Overview ever flagging it. */
export async function countNewLeads(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "new");

  if (error) return 0;
  return count ?? 0;
}

export type LeadsPipelineSnapshot = {
  new: number;
  contacted: number;
  followUp: number;
  trial: number;
  converted: number;
  lost: number;
  /** new + contacted + follow_up + trial — leads still genuinely "in
   * track", as opposed to a closed outcome (converted/lost). */
  active: number;
  conversionRate: number;
};

export const EMPTY_LEADS_PIPELINE: LeadsPipelineSnapshot = {
  new: 0,
  contacted: 0,
  followUp: 0,
  trial: 0,
  converted: 0,
  lost: 0,
  active: 0,
  conversionRate: 0,
};

/**
 * Overview's "Leads pipeline" card — a status-only projection (no name,
 * phone, source, notes — none of it is needed for a count), so this stays
 * cheap even for a branch with a large pipeline. Capped at 1000, a generous
 * margin over `listLeads`'s own 500-row bound for the full board.
 */
export async function getLeadsPipelineSnapshot(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<LeadsPipelineSnapshot> {
  const { data, error } = await supabase
    .from("leads")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .limit(1000);

  if (error || !data) return EMPTY_LEADS_PIPELINE;

  const counts: Record<LeadStatus, number> = {
    new: 0,
    contacted: 0,
    follow_up: 0,
    trial: 0,
    converted: 0,
    lost: 0,
  };
  for (const row of data) counts[row.status] += 1;

  const active = counts.new + counts.contacted + counts.follow_up + counts.trial;
  const total = data.length;
  const conversionRate = total > 0 ? Math.round((counts.converted / total) * 100) : 0;

  return {
    new: counts.new,
    contacted: counts.contacted,
    followUp: counts.follow_up,
    trial: counts.trial,
    converted: counts.converted,
    lost: counts.lost,
    active,
    conversionRate,
  };
}

export type LeadSummary = {
  total: number;
  byStatus: Record<LeadStatus, number>;
  conversionRate: number;
  bySource: { source: LeadSource; total: number; converted: number; conversionRate: number }[];
};

/** Summary metrics + per-source performance, folded out of the same bounded
 * list the board already loads — no separate aggregate query needed at this
 * data size (Phase 12's own bar: don't add a query the in-memory fold
 * already answers). */
export function summarizeLeads(leads: LeadRow[]): LeadSummary {
  const byStatus: Record<LeadStatus, number> = {
    new: 0,
    contacted: 0,
    follow_up: 0,
    trial: 0,
    converted: 0,
    lost: 0,
  };
  const sourceMap = new Map<LeadSource, { total: number; converted: number }>();

  for (const lead of leads) {
    byStatus[lead.status] += 1;
    const entry = sourceMap.get(lead.source) ?? { total: 0, converted: 0 };
    entry.total += 1;
    if (lead.status === "converted") entry.converted += 1;
    sourceMap.set(lead.source, entry);
  }

  const total = leads.length;
  const conversionRate = total > 0 ? Math.round((byStatus.converted / total) * 100) : 0;
  const bySource = [...sourceMap.entries()]
    .map(([source, v]) => ({
      source,
      total: v.total,
      converted: v.converted,
      conversionRate: v.total > 0 ? Math.round((v.converted / v.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);

  return { total, byStatus, conversionRate, bySource };
}
