import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type LeadRow = Database["public"]["Tables"]["leads"]["Row"];
export type LeadStatus = LeadRow["status"];
export type LeadSource = LeadRow["source"];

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
 * lost one has been given up on, so neither is owed a call.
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
    .not("status", "in", "(converted,lost)");

  // Migration 0058 may not be applied, or this role may not read leads at
  // all — either way there is nothing to alert about, and an alert strip is
  // never a reason to take Overview down.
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

export type LeadSummary = {
  total: number;
  byStatus: Record<LeadStatus, number>;
  conversionRate: number;
  bySource: { source: LeadSource; total: number; converted: number }[];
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
    .map(([source, v]) => ({ source, total: v.total, converted: v.converted }))
    .sort((a, b) => b.total - a.total);

  return { total, byStatus, conversionRate, bySource };
}
