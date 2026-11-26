import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { deriveMemberStatus, membershipCoverageEndDate, pickCurrentTerm } from "@/core/membership/status";
import { quoteOrFilterValue } from "@/core/db/or-filter";

export type MemberRow = Database["public"]["Tables"]["members"]["Row"];

export async function listMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<MemberRow[]> {
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(`Failed to load members: ${error.message}`);
  }

  return data ?? [];
}

export type MemberListItem = {
  id: string;
  memberCode: string;
  name: string;
  initials: string;
  phone: string | null;
  /** Only used by the list's search, which matches email like the old server ILIKE did. */
  email: string | null;
  status: "Active" | "Expiring" | "Expired" | "Frozen" | "No plan";
  planName: string | null;
  endsOn: string | null;
  /** Start date of a booked term that hasn't begun yet; null otherwise. */
  startsOn: string | null;
  /** The date this member joined the gym (`members.joined_on`) — drives the
   * "Joining date range" filter and the "Newest/Oldest added" sort. */
  joinedOn: string;
  avatarSource: string | null;
  /** The current term's id/raw status (not the derived display `status`
   * above) — what Freeze/Unfreeze needs to act on. Null with no live term. */
  subscriptionId: string | null;
  subscriptionStatus: string | null;
};

export type MembersWithStatusResult = { items: MemberListItem[]; truncated: boolean };

export type MembersDirectoryPage = {
  rows: MemberListItem[];
  total: number;
  page: number;
  branchActive: number;
  revenueMinor: number | null;
  summary: {
    total: number;
    expiring: number;
    expired: number;
    frozen: number;
    planOptions: string[];
  };
};

export async function listMembersDirectoryPage(
  supabase: SupabaseClient<Database>,
  args: Database["public"]["Functions"]["members_directory_page"]["Args"],
): Promise<MembersDirectoryPage | null> {
  const { data, error } = await supabase.rpc("members_directory_page", args);
  if (error?.code === "PGRST202") return null;
  if (error) throw error;
  return data as unknown as MembersDirectoryPage;
}

// Temporary cap for deployments where members_directory_page is pending.
const MAX_MEMBERS_FETCH = 2000;

/**
 * Members for a branch, each annotated with a display status derived from
 * their current membership term — mirrors the Active/Expiring(≤7d)/Expired
 * split `getOverviewStats` already uses, so the Members list and the
 * Overview tiles agree on what "expiring" means. A member with no term at
 * all (or only a frozen/cancelled one) falls back to "No plan".
 */
export async function listMembersWithStatus(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  todayIso: string,
  search?: string,
): Promise<MembersWithStatusResult> {
  // Strip % so a search term can't inject its own ILIKE wildcard — the
  // literal %…% wrapper below is the only wildcarding this search does.
  // Reserved PostgREST filter characters (`,`, `.`, `(`, `)`) are handled
  // by quoting the value (quoteOrFilterValue), not by denylisting them
  // here — a denylist is easy to leave incomplete.
  const trimmed = search?.trim().replace(/%/g, "");
  const searchFilter = trimmed
    ? (() => {
        const quoted = quoteOrFilterValue(`%${trimmed}%`);
        // Name, phone, member ID and email — matching the search field's
        // own placeholder ("Search by name, phone, email or member ID").
        return `first_name.ilike.${quoted},last_name.ilike.${quoted},phone_e164.ilike.${quoted},member_code.ilike.${quoted},email.ilike.${quoted}`;
      })()
    : null;

  let query = supabase
    .from("members")
    .select("id, member_code, first_name, last_name, phone_e164, email, joined_on, avatar_url, avatar_path")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(MAX_MEMBERS_FETCH);
  if (searchFilter) query = query.or(searchFilter);

  let { data: members, error } = await query;

  if (error?.code === "42703") {
    // migration 0015/0029 (adds members.avatar_url/avatar_path) not
    // applied yet on this deployment — degrade to no photos rather than
    // breaking the whole list, same pattern as the Settings-page 42P01
    // fallback.
    let fallbackQuery = supabase
      .from("members")
      .select("id, member_code, first_name, last_name, phone_e164, email, joined_on")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(MAX_MEMBERS_FETCH);
    if (searchFilter) fallbackQuery = fallbackQuery.or(searchFilter);
    const fallback = await fallbackQuery;
    members =
      fallback.data?.map((m) => ({
        ...m,
        avatar_url: null as string | null,
        avatar_path: null as string | null,
      })) ?? null;
    error = fallback.error;
  }

  if (error) {
    throw new Error(`Failed to load members: ${error.message}`);
  }
  if (!members || members.length === 0) return { items: [], truncated: false };
  const truncated = members.length >= MAX_MEMBERS_FETCH;

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, plan_name_snapshot, start_date, end_date, status, group_id")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .in(
      "member_id",
      members.map((m) => m.id),
    )
    .order("end_date", { ascending: false });

  if (subsError) {
    throw new Error(`Failed to load memberships: ${subsError.message}`);
  }

  // Group every term per member and let `pickCurrentTerm` decide which one
  // counts, rather than "highest end_date wins" — that surfaced a renewal
  // booked for next month as the member's current plan, and disagreed with
  // the Overview tiles about who is active. It also subsumes the older
  // "prefer a live row over a cancelled/expired one" heuristic this
  // replaced: a frozen term keeps its pre-freeze end_date, so it could sort
  // behind an older cancelled row with a later end_date.
  const termsByMember = new Map<
    string,
    { id: string; plan_name_snapshot: string; start_date: string; end_date: string; status: string; group_id: string }[]
  >();
  for (const s of subs ?? []) {
    const list = termsByMember.get(s.member_id);
    if (list) list.push(s);
    else termsByMember.set(s.member_id, [s]);
  }

  const items = members.map((m) => {
    const terms = termsByMember.get(m.id) ?? [];
    const sub = pickCurrentTerm(terms, todayIso);
    return {
      id: m.id,
      memberCode: m.member_code,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      initials: `${m.first_name[0] ?? ""}${m.last_name?.[0] ?? ""}`.toUpperCase(),
      phone: m.phone_e164,
      email: m.email ?? null,
      status: deriveMemberStatus(terms, todayIso),
      planName: sub?.plan_name_snapshot ?? null,
      endsOn: membershipCoverageEndDate(terms, todayIso),
      startsOn: sub?.start_date && sub.start_date > todayIso ? sub.start_date : null,
      joinedOn: m.joined_on,
      avatarSource: m.avatar_path ?? m.avatar_url,
      subscriptionId: sub?.id ?? null,
      subscriptionStatus: sub?.status ?? null,
    };
  });

  return { items, truncated };
}

export type DeletedMemberItem = {
  id: string;
  name: string;
  phone: string | null;
  deletedAt: string;
};

/** A head-only count for the Members page's "Deleted members (N)" link —
 * cheaper than fetching `listDeletedMembers`' full rows just to read
 * `.length`, same `{ count: "exact", head: true }` pattern used throughout
 * this app for a badge/label count. */
export async function countDeletedMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("members")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .not("deleted_at", "is", null);

  if (error) {
    throw new Error(`Failed to count deleted members: ${error.message}`);
  }

  return count ?? 0;
}

/** Soft-deleted members for the "Deleted members" restore view — mirror
 * image of listMembers's `is("deleted_at", null)` filter. */
export async function listDeletedMembers(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<DeletedMemberItem[]> {
  const { data, error } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, deleted_at")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(`Failed to load deleted members: ${error.message}`);
  }

  return (data ?? []).map((m) => ({
    id: m.id,
    name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
    phone: m.phone_e164,
    deletedAt: m.deleted_at as string,
  }));
}

export async function getMemberById(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<MemberRow | null> {
  const { data, error } = await supabase
    .from("members")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("id", memberId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load member: ${error.message}`);
  }

  return data;
}
