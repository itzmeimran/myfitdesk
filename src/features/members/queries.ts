import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { deriveMembershipStatus } from "@/core/membership/status";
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
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(`Failed to load members: ${error.message}`);
  }

  return data ?? [];
}

export type MemberListItem = {
  id: string;
  name: string;
  initials: string;
  phone: string | null;
  status: "Active" | "Expiring" | "Expired" | "No plan";
  planName: string | null;
  endsOn: string | null;
  avatarUrl: string | null;
};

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
  search?: string,
): Promise<MemberListItem[]> {
  // Strip % so a search term can't inject its own ILIKE wildcard — the
  // literal %…% wrapper below is the only wildcarding this search does.
  // Reserved PostgREST filter characters (`,`, `.`, `(`, `)`) are handled
  // by quoting the value (quoteOrFilterValue), not by denylisting them
  // here — a denylist is easy to leave incomplete.
  const trimmed = search?.trim().replace(/%/g, "");
  const searchFilter = trimmed
    ? (() => {
        const quoted = quoteOrFilterValue(`%${trimmed}%`);
        return `first_name.ilike.${quoted},last_name.ilike.${quoted},phone_e164.ilike.${quoted}`;
      })()
    : null;

  let query = supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, avatar_url")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(500);
  if (searchFilter) query = query.or(searchFilter);

  let { data: members, error } = await query;

  if (error?.code === "42703") {
    // migration 0015 (adds members.avatar_url) not applied yet on this
    // deployment — degrade to no photos rather than breaking the whole
    // list, same pattern as the Settings-page 42P01 fallback.
    let fallbackQuery = supabase
      .from("members")
      .select("id, first_name, last_name, phone_e164")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500);
    if (searchFilter) fallbackQuery = fallbackQuery.or(searchFilter);
    const fallback = await fallbackQuery;
    members = fallback.data?.map((m) => ({ ...m, avatar_url: null as string | null })) ?? null;
    error = fallback.error;
  }

  if (error) {
    throw new Error(`Failed to load members: ${error.message}`);
  }
  if (!members || members.length === 0) return [];

  const { data: subs, error: subsError } = await supabase
    .from("member_subscriptions")
    .select("member_id, plan_name_snapshot, end_date, status")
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

  const currentByMember = new Map<
    string,
    { plan_name_snapshot: string; end_date: string; status: string }
  >();
  for (const s of subs ?? []) {
    const existing = currentByMember.get(s.member_id);
    if (!existing || (existing.status !== "active" && s.status === "active")) {
      currentByMember.set(s.member_id, s);
    }
  }

  return members.map((m) => {
    const sub = currentByMember.get(m.id) ?? null;
    const status = deriveMembershipStatus(sub);
    return {
      id: m.id,
      name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
      initials: `${m.first_name[0] ?? ""}${m.last_name?.[0] ?? ""}`.toUpperCase(),
      phone: m.phone_e164,
      status,
      planName: sub?.plan_name_snapshot ?? null,
      endsOn: sub?.end_date ?? null,
      avatarUrl: m.avatar_url,
    };
  });
}

export type DeletedMemberItem = {
  id: string;
  name: string;
  phone: string | null;
  deletedAt: string;
};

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
