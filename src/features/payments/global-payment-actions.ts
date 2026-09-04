"use server";

import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { quoteOrFilterValue } from "@/core/db/or-filter";
import { listSubscriptionsForMember, type SubscriptionRow } from "@/features/subscriptions/queries";

export type MemberSearchResult = { id: string; name: string; phone: string | null };

/** Backs the global "Add payment" flow's member-search step — same
 * name-or-phone ilike search MembersFilterBar already uses, capped small
 * since this is a picker, not a full list. */
export async function searchMembersForPayment(query: string): Promise<MemberSearchResult[]> {
  const ctx = await getSessionContext();
  if (!ctx.currentBranch) return [];
  // See listMembersWithStatus (features/members/queries.ts) for why % is
  // stripped but reserved filter characters are quoted, not denylisted.
  const trimmed = query.trim().replace(/%/g, "");
  if (!trimmed) return [];
  const quoted = quoteOrFilterValue(`%${trimmed}%`);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .is("deleted_at", null)
    .or(`first_name.ilike.${quoted},last_name.ilike.${quoted},phone_e164.ilike.${quoted}`)
    .limit(8);

  if (error) throw new Error(`Couldn't search members: ${error.message}`);

  return (data ?? []).map((m) => ({
    id: m.id,
    name: `${m.first_name} ${m.last_name ?? ""}`.trim(),
    phone: m.phone_e164,
  }));
}

export async function getMemberSubscriptionsForPayment(memberId: string): Promise<SubscriptionRow[]> {
  const ctx = await getSessionContext();
  const supabase = await createClient();
  return listSubscriptionsForMember(supabase, ctx.organization.id, memberId);
}
