import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import {
  DEFAULT_LEADS_PAGE_SIZE,
  LEADS_PAGE_SIZES,
  LEAD_SOURCE_FILTERS,
  type LeadSourceFilter,
  type LeadStatusFilter,
} from "./board-filters";

export type LeadRow = Database["public"]["Tables"]["leads"]["Row"];
export type LeadStatus = LeadRow["status"];
export type LeadSource = LeadRow["source"];
export type LeadActivityRow = Database["public"]["Tables"]["lead_activities"]["Row"];

export type LeadBoardPage = {
  leads: LeadRow[];
  summary: LeadSummary;
  filteredTotal: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type LeadBoardPayload = {
  rows?: unknown;
  filteredTotal?: unknown;
  pageSize?: unknown;
  offset?: unknown;
  summary?: unknown;
};

function finiteCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

function summaryFromPayload(value: unknown): LeadSummary {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const rawStatuses = raw.byStatus && typeof raw.byStatus === "object"
    ? (raw.byStatus as Record<string, unknown>)
    : {};
  const byStatus: Record<LeadStatus, number> = {
    new: finiteCount(rawStatuses.new),
    contacted: finiteCount(rawStatuses.contacted),
    follow_up: finiteCount(rawStatuses.follow_up),
    trial: finiteCount(rawStatuses.trial),
    converted: finiteCount(rawStatuses.converted),
    lost: finiteCount(rawStatuses.lost),
  };
  const validSources = new Set<LeadSource>(LEAD_SOURCE_FILTERS.filter((source): source is LeadSource => source !== "all"));
  const bySource = Array.isArray(raw.bySource)
    ? raw.bySource.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const item = entry as Record<string, unknown>;
        if (typeof item.source !== "string" || !validSources.has(item.source as LeadSource)) return [];
        const total = finiteCount(item.total);
        const converted = finiteCount(item.converted);
        return [{
          source: item.source as LeadSource,
          total,
          converted,
          conversionRate: total > 0 ? Math.round((converted / total) * 100) : 0,
        }];
      })
    : [];
  const total = finiteCount(raw.total);

  return {
    total,
    byStatus,
    conversionRate: total > 0 ? Math.round((byStatus.converted / total) * 100) : 0,
    bySource,
  };
}

/**
 * One server-filtered lead page plus exact counts from migration 0170.
 * The function is SECURITY INVOKER, so the existing branch and owner/staff
 * RLS policy still decides which rows the signed-in caller may see.
 */
export async function listLeadsPage(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  filters: {
    status: LeadStatusFilter;
    source: LeadSourceFilter;
    query: string;
    todayIso: string;
    page: number;
    pageSize: number;
  },
): Promise<LeadBoardPage> {
  const requestedPage = Number.isSafeInteger(filters.page)
    ? Math.min(Math.max(1, Math.trunc(filters.page)), 1_000_000)
    : 1;
  const requestedPageSize = LEADS_PAGE_SIZES.includes(filters.pageSize as (typeof LEADS_PAGE_SIZES)[number])
    ? filters.pageSize
    : DEFAULT_LEADS_PAGE_SIZE;
  const { data, error } = await supabase.rpc("lead_board_page", {
    p_organization_id: organizationId,
    p_branch_id: branchId,
    p_status: filters.status === "all" ? null : filters.status,
    p_source: filters.source === "all" ? null : filters.source,
    p_search: filters.query.trim().slice(0, 100) || null,
    p_today: filters.todayIso,
    p_page_size: requestedPageSize,
    p_offset: (requestedPage - 1) * requestedPageSize,
  });

  if (error) throw new Error(`Failed to load leads: ${error.message}`);
  const payload = data && typeof data === "object" && !Array.isArray(data)
    ? (data as LeadBoardPayload)
    : {};
  const filteredTotal = finiteCount(payload.filteredTotal);
  const pageSize = finiteCount(payload.pageSize) || requestedPageSize;
  const offset = finiteCount(payload.offset);
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));

  return {
    leads: Array.isArray(payload.rows) ? (payload.rows as LeadRow[]) : [],
    summary: summaryFromPayload(payload.summary),
    filteredTotal,
    page: Math.floor(offset / pageSize) + 1,
    pageSize,
    totalPages,
  };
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
  const { count, error } = await dueLeadFollowUpsQuery(supabase, organizationId, branchId, todayIso, true);

  // Migration 0058/0080 may not be applied, or this role may not read leads
  // at all — either way there is nothing to alert about, and an alert strip
  // is never a reason to take Overview down.
  if (error) return 0;
  return count ?? 0;
}

function dueLeadFollowUpsQuery(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  todayIso: string,
  head: boolean,
) {
  return supabase
    .from("leads")
    .select("id, name, follow_up_date", { count: "exact", head })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .not("follow_up_date", "is", null)
    .lte("follow_up_date", todayIso)
    .is("follow_up_completed_at", null)
    .not("status", "in", "(converted,lost)");
}

/** Oldest due first. The full filtered queue remains accessible on Leads. */
export async function listDueLeadFollowUps(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  todayIso: string,
  limit: number,
): Promise<{ rows: { id: string; name: string; dueOn: string }[]; total: number }> {
  const { data, count, error } = await dueLeadFollowUpsQuery(supabase, organizationId, branchId, todayIso, false)
    .order("follow_up_date")
    .order("id")
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []).flatMap((lead) => lead.follow_up_date
    ? [{ id: lead.id, name: lead.name, dueOn: lead.follow_up_date }]
    : []);
  return { rows, total: count ?? rows.length };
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
 * Overview's "Leads pipeline" card uses the same exact branch aggregates as
 * the board. Asking for one row keeps the payload small; no lead-count cap is
 * involved.
 */
export async function getLeadsPipelineSnapshot(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<LeadsPipelineSnapshot> {
  const { data, error } = await supabase.rpc("lead_board_page", {
    p_organization_id: organizationId,
    p_branch_id: branchId,
    p_page_size: 1,
    p_offset: 0,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return EMPTY_LEADS_PIPELINE;
  const summary = summaryFromPayload((data as LeadBoardPayload).summary);
  const counts = summary.byStatus;
  const active = counts.new + counts.contacted + counts.follow_up + counts.trial;

  return {
    new: counts.new,
    contacted: counts.contacted,
    followUp: counts.follow_up,
    trial: counts.trial,
    converted: counts.converted,
    lost: counts.lost,
    active,
    conversionRate: summary.conversionRate,
  };
}

export type LeadSummary = {
  total: number;
  byStatus: Record<LeadStatus, number>;
  conversionRate: number;
  bySource: { source: LeadSource; total: number; converted: number; conversionRate: number }[];
};
