"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { quoteOrFilterValue } from "@/core/db/or-filter";
import {
  getMemberPaymentContext,
  type MemberPaymentContext,
} from "@/features/payments/payment-context";
import { listActivePlans, type PlanRow } from "@/features/subscriptions/queries";
import { listStaffDirectory } from "@/features/staff/queries";
import { realName } from "@/core/text/display-name";

export type MemberSearchResult = { id: string; name: string; phone: string | null; memberCode: string };

/** Backs the "Recently joined" list shown before anything is typed — same
 * shape as a search result, plus the date joined so the row can say when. */
export type RecentMemberResult = MemberSearchResult & { joinedOn: string };

/**
 * The last few members added to this branch — shown under the search box the
 * moment the sheet opens, before anyone types anything, so the common case
 * (a member who just walked up and just joined) doesn't need to be searched
 * for at all. Newest first, capped small since this is a shortcut list, not
 * the full Members screen.
 */
export async function listRecentlyJoinedMembersForPayment(): Promise<RecentMemberResult[]> {
  const ctx = await getSessionContext();
  if (!ctx.currentBranch) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select("id, member_code, first_name, last_name, phone_e164, joined_on")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .is("deleted_at", null)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(6);

  if (error) throw new Error(`Couldn't load recently joined members: ${error.message}`);

  return (data ?? []).map((m) => ({
    id: m.id,
    memberCode: m.member_code,
    name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
    phone: m.phone_e164,
    joinedOn: m.joined_on,
  }));
}

/** Backs the global "Add payment" flow's member-search step (and, reused as
 *-is, the inventory sale form's optional "Purchased by" picker) — same
 * name/phone/member-code ilike search MembersFilterBar already uses, capped
 * small since this is a picker, not a full list. */
export async function searchMembersForPayment(query: string, branchId?: string): Promise<MemberSearchResult[]> {
  const ctx = await getSessionContext(branchId);
  if (!ctx.currentBranch || (branchId && ctx.currentBranch.id !== branchId)) return [];
  // See listMembersWithStatus (features/members/queries.ts) for why % is
  // stripped but reserved filter characters are quoted, not denylisted.
  const trimmed = query.trim().replace(/%/g, "");
  if (!trimmed) return [];
  const quoted = quoteOrFilterValue(`%${trimmed}%`);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select("id, member_code, first_name, last_name, phone_e164")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .is("deleted_at", null)
    .eq("status", "active")
    .or(
      `first_name.ilike.${quoted},last_name.ilike.${quoted},phone_e164.ilike.${quoted},member_code.ilike.${quoted}`,
    )
    .limit(8);

  if (error) throw new Error(`Couldn't search members: ${error.message}`);

  return (data ?? []).map((m) => ({
    id: m.id,
    memberCode: m.member_code,
    name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
    phone: m.phone_e164,
  }));
}

/** Everything the payment form needs about one member, loaded on demand
 * once they are picked in the global "Add payment" flow — the same context
 * the member-detail page resolves server-side, so both entry points ask the
 * same question and get the same defaults. */
export async function getMemberPaymentContextForPayment(
  memberId: string,
): Promise<MemberPaymentContext | null> {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  return getMemberPaymentContext(supabase, ctx, memberId);
}

export type AddMemberOptions = {
  plans: PlanRow[];
  branches: { id: string; name: string }[];
  defaultBranchId: string;
  trainers: { id: string; name: string; branchId: string }[];
};

/**
 * What `AddMemberForm` needs to run, loaded on demand.
 *
 * Passed as props everywhere else, but the global Add-payment sheet is
 * rendered from `dashboard-chrome.tsx` — a Client Component in the layout,
 * which structurally cannot read `?branch=` (see the branch-switcher notes
 * in CLAUDE.md) and has no server data of its own. Fetching this only when
 * someone actually chooses "Add new member" also keeps it off the cost of
 * every dashboard navigation.
 */
export async function getAddMemberOptions(): Promise<AddMemberOptions | null> {
  const ctx = await getSessionContext();
  if (!ctx.currentBranch) return null;

  const supabase = await createClient();
  const [plans, staff] = await Promise.all([
    listActivePlans(supabase, ctx.organization.id, ctx.currentBranch.gym_id),
    listStaffDirectory(supabase, ctx.organization.id),
  ]);

  return {
    plans,
    branches: ctx.branches
      .filter((b) => b.status === "active")
      .map((b) => ({ id: b.id, name: b.name })),
    defaultBranchId: ctx.currentBranch.id,
    trainers: staff
      .filter((s) => s.role === "trainer" && s.branch_id)
      .map((s) => ({
        id: s.id,
        name: realName({ firstName: s.first_name, lastName: s.last_name }) ?? "Unnamed trainer",
        branchId: s.branch_id as string,
      })),
  };
}
