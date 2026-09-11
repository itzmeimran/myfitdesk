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
