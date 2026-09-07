import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

export type PaymentRow = Database["public"]["Tables"]["payments"]["Row"];

export type PaginatedPayments = { payments: PaymentRow[]; total: number };

/**
 * DB-level paginated (not the old hard `.limit(100)`, which silently
 * dropped every payment past the 100th with no way to see them) — `page`
 * is 1-indexed, matching MembersPager's own convention (features/members/
 * components/MembersPager.tsx), reused as-is for the Payments page.
 */
export async function listPaymentsForBranch(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  page = 1,
  pageSize = 25,
  /** When `true`, filters to `pending_confirmation` rows at the database
   * level — the "Chase dues" view (P3.3). Never a client-side slice of the
   * full list: a staff member's RLS-scoped read (migration 0025) already
   * only ever returns rows they may see, and adding `.eq("status", ...)`
   * keeps that same query shape rather than fetching everything and
   * filtering after the fact. */
  duesOnly = false,
): Promise<PaginatedPayments> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("payments")
    .select("*", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId);

  if (duesOnly) query = query.eq("status", "pending_confirmation");

  // created_at as a tiebreaker: backdated payments (Payment Date, see
  // paid-at.ts) can now land on the same calendar day, or even collide
  // exactly when several are backdated to the same past date — without a
  // secondary key, Postgres's order among equal paid_at values isn't
  // guaranteed stable across pages.
  const { data, error, count } = await query
    .order("paid_at", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) {
    throw new Error(`Failed to load payments: ${error.message}`);
  }

  return { payments: data ?? [], total: count ?? 0 };
}

export async function listPaymentsForMember(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  memberId: string,
): Promise<PaymentRow[]> {
  const { data, error } = await supabase
    .from("payments")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("member_id", memberId)
    .order("paid_at", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load payments: ${error.message}`);
  }

  return data ?? [];
}

export type PendingConfirmationPayment = {
  id: string;
  memberId: string;
  memberName: string;
  amountMinor: number;
  currency: string;
  method: string;
  paidAt: string;
};

/** The oldest-waiting UPI payments still needing an owner's confirm/reject,
 * for the notifications bell — oldest first, since those are the most
 * overdue to act on. */
export async function listPendingConfirmationPayments(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  limit = 5,
): Promise<PendingConfirmationPayment[]> {
  const { data: payments, error } = await supabase
    .from("payments")
    .select("id, member_id, amount_minor, currency, method, paid_at")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "pending_confirmation")
    .order("paid_at", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    throw new Error(`Failed to load pending payments: ${error.message}`);
  }
  if (!payments || payments.length === 0) return [];

  const memberIds = [...new Set(payments.map((p) => p.member_id))];
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name")
    .in("id", memberIds);

  if (membersError) {
    throw new Error(`Failed to load pending payments: ${membersError.message}`);
  }

  const namesById = new Map(
    (members ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );

  return payments.map((p) => ({
    id: p.id,
    memberId: p.member_id,
    memberName: namesById.get(p.member_id) ?? "Member",
    amountMinor: p.amount_minor,
    currency: p.currency,
    method: p.method,
    paidAt: p.paid_at,
  }));
}
