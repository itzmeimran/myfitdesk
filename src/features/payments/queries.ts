import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { daysBetweenIso } from "@/core/membership/status";
import { zonedDayIso } from "@/core/dates/timezone";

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
   * full list: RLS already restricts the caller to allowed branch receipts
   * (owner/staff only), and adding `.eq("status", ...)`
   * keeps that same query shape rather than fetching everything and
   * filtering after the fact. */
  duesOnly = false,
  /** Restricts to one payment method at the database level, for the
   * Transactions screen's method filter — same reasoning as `duesOnly`:
   * filtering here keeps the total count and the pager honest, which a
   * client-side slice of one page could not. `null` means every method. */
  method: PaymentRow["method"] | null = null,
  /** `paid_at` bounds, both already resolved to UTC instants (see
   * `resolvePaymentDateRange` in the Payments page) — `to` is EXCLUSIVE, so
   * callers pass the start of the day *after* the last day they want
   * included. `null` means no date filter. Applied at the database level for
   * the same reason as `duesOnly`/`method`: total/pager honesty. */
  dateRange: { fromInstant: string; toInstant: string } | null = null,
): Promise<PaginatedPayments> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("payments")
    .select("*", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId);

  if (duesOnly) {
    const { data: activeMembers, error: membersError } = await supabase
      .from("members")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "active")
      .is("deleted_at", null);
    if (membersError) throw new Error(`Failed to load payments: ${membersError.message}`);
    const memberIds = (activeMembers ?? []).map((member) => member.id);
    if (memberIds.length === 0) return { payments: [], total: 0 };
    query = query.eq("status", "pending_confirmation").in("member_id", memberIds);
  }
  if (method) query = query.eq("method", method);
  if (dateRange) query = query.gte("paid_at", dateRange.fromInstant).lt("paid_at", dateRange.toInstant);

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
  const { data: activeMembers, error: activeMembersError } = await supabase
    .from("members")
    .select("id, first_name, last_name")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .is("deleted_at", null);
  if (activeMembersError) throw new Error(`Failed to load pending payments: ${activeMembersError.message}`);
  const activeMemberIds = (activeMembers ?? []).map((member) => member.id);
  if (activeMemberIds.length === 0) return [];

  const { data: payments, error } = await supabase
    .from("payments")
    .select("id, member_id, amount_minor, currency, method, paid_at")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "pending_confirmation")
    .in("member_id", activeMemberIds)
    .order("paid_at", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    throw new Error(`Failed to load pending payments: ${error.message}`);
  }
  if (!payments || payments.length === 0) return [];

  const namesById = new Map(
    (activeMembers ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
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

export type OutstandingDueRow = {
  paymentId: string;
  memberId: string;
  memberName: string;
  planName: string | null;
  paidAt: string;
  daysOutstanding: number;
  amountMinor: number;
  currency: string;
  method: string;
};

/**
 * Every payment this branch is still waiting to confirm, oldest first —
 * "Outstanding Dues" for the Financial Reports navigator. Deliberately not
 * scoped to the selected report period: a due doesn't stop being owed
 * because the calendar page changed, matching how the Payments screen's own
 * "Chase dues" view (`listPaymentsForBranch(..., duesOnly: true)`) already
 * works and how the design itself frames this report ("as of today").
 * `timeZone` is the branch's own, used only to compute `daysOutstanding` in
 * the days the owner actually experiences rather than raw UTC.
 */
/** Member ids with a payment still awaiting confirmation on this branch —
 * all the Members list's "Payment due" filter needs. One query, ids only;
 * the list itself already restricts to active, non-deleted members, which is
 * the rest of what `listOutstandingDues` checks. Visibility follows
 * `payments_select` (0025), exactly as `listOutstandingDues` does. */
export async function listMemberIdsWithPendingPayments(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from("payments")
    .select("member_id")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "pending_confirmation")
    .limit(2000);
  if (error) throw new Error(`Failed to load outstanding dues: ${error.message}`);
  return [...new Set((data ?? []).map((r) => r.member_id))];
}

export async function listOutstandingDues(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timeZone: string,
  todayIso: string,
  page = 1,
  pageSize = 25,
): Promise<{ rows: OutstandingDueRow[]; total: number; totalAmountMinor: number }> {
  // Fetched in full (capped, like every other bounded "extras" list in this
  // app) rather than DB-paginated: the hero KPI needs the total owed across
  // every pending payment, not just the page on screen, and a gym's count of
  // still-pending payments doesn't approach a scale where that's expensive.
  const { data: activeMembers, error: activeMembersError } = await supabase
    .from("members")
    .select("id, first_name, last_name")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .is("deleted_at", null);
  if (activeMembersError) throw new Error(`Failed to load outstanding dues: ${activeMembersError.message}`);
  const activeMemberIds = (activeMembers ?? []).map((member) => member.id);
  if (activeMemberIds.length === 0) return { rows: [], total: 0, totalAmountMinor: 0 };

  const { data, error } = await supabase
    .from("payments")
    .select("id, member_id, subscription_id, amount_minor, currency, method, paid_at")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "pending_confirmation")
    .in("member_id", activeMemberIds)
    .order("paid_at", { ascending: true })
    .limit(2000);

  if (error) throw new Error(`Failed to load outstanding dues: ${error.message}`);
  const allRows = data ?? [];
  const totalAmountMinor = allRows.reduce((sum, r) => sum + r.amount_minor, 0);
  const from = (page - 1) * pageSize;
  const rows = allRows.slice(from, from + pageSize);
  if (rows.length === 0) return { rows: [], total: allRows.length, totalAmountMinor };

  const subscriptionIds = [...new Set(rows.map((r) => r.subscription_id).filter((id): id is string => id !== null))];

  const subsResult =
    subscriptionIds.length > 0
      ? await supabase.from("member_subscriptions").select("id, plan_name_snapshot").in("id", subscriptionIds)
      : { data: [] as { id: string; plan_name_snapshot: string }[], error: null };

  if (subsResult.error) throw new Error(`Failed to load outstanding dues: ${subsResult.error.message}`);

  const namesById = new Map(
    (activeMembers ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );
  const planById = new Map((subsResult.data ?? []).map((s) => [s.id, s.plan_name_snapshot]));

  return {
    rows: rows.map((r) => ({
      paymentId: r.id,
      memberId: r.member_id,
      memberName: namesById.get(r.member_id) ?? "Member",
      planName: r.subscription_id ? (planById.get(r.subscription_id) ?? null) : null,
      paidAt: r.paid_at,
      daysOutstanding: Math.max(0, daysBetweenIso(zonedDayIso(r.paid_at, timeZone), todayIso)),
      amountMinor: r.amount_minor,
      currency: r.currency,
      method: r.method,
    })),
    total: allRows.length,
    totalAmountMinor,
  };
}

export type RefundRow = {
  paymentId: string;
  invoiceNumber: string | null;
  memberId: string;
  memberName: string;
  refundedAt: string;
  amountMinor: number;
  currency: string;
  method: string;
};

/** Refunds that happened within the given instant range, newest first —
 * matched on `refunded_at`, the same attribution `getFinancialReport` uses
 * (a refund belongs to when it happened, not when the original payment was
 * taken). This schema has no separate "manual adjustment" transaction type —
 * every change to a recorded payment shows here as a refund. */
export async function listRefunds(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  range: { fromInstant: string; toInstantExclusive: string },
  page = 1,
  pageSize = 25,
): Promise<{ rows: RefundRow[]; total: number }> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const { data, error, count } = await supabase
    .from("payments")
    .select("id, member_id, invoice_number, amount_minor, currency, method, refunded_at, paid_at", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "refunded")
    // Pre-migration-0023 rows have no refunded_at — they fall back to
    // paid_at so a refund from before that column existed still shows
    // somewhere, matching getFinancialReport's own fallback.
    .or(
      `and(refunded_at.gte.${range.fromInstant},refunded_at.lt.${range.toInstantExclusive}),and(refunded_at.is.null,paid_at.gte.${range.fromInstant},paid_at.lt.${range.toInstantExclusive})`,
    )
    .order("refunded_at", { ascending: false, nullsFirst: false })
    .order("paid_at", { ascending: false })
    .range(from, to);

  if (error) throw new Error(`Failed to load refunds: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) return { rows: [], total: count ?? 0 };

  const memberIds = [...new Set(rows.map((r) => r.member_id))];
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name")
    .in("id", memberIds);
  if (membersError) throw new Error(`Failed to load refunds: ${membersError.message}`);

  const namesById = new Map(
    (members ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );

  return {
    rows: rows.map((r) => ({
      paymentId: r.id,
      invoiceNumber: r.invoice_number,
      memberId: r.member_id,
      memberName: namesById.get(r.member_id) ?? "Member",
      refundedAt: r.refunded_at ?? r.paid_at,
      amountMinor: r.amount_minor,
      currency: r.currency,
      method: r.method,
    })),
    total: count ?? 0,
  };
}

export type ReportPaymentRow = {
  paymentId: string;
  invoiceNumber: string | null;
  memberName: string;
  paidAt: string;
  method: string;
  amountMinor: number;
  currency: string;
  status: PaymentRow["status"];
};

/** Member-name-joined page of payments for a Financial Reports table
 * (Payment Collections today; shared by Transaction Ledger's payments
 * half) — the DB does the paging, same shape as `listPaymentsForBranch`,
 * with the join `listPendingConfirmationPayments`/the Payments page already
 * establish for turning a bare `member_id` into a display name. */
export async function listPaymentsForReportTable(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  range: { fromInstant: string; toInstantExclusive: string } | null,
  statuses: PaymentRow["status"][] | null,
  page = 1,
  pageSize = 25,
): Promise<{ rows: ReportPaymentRow[]; total: number }> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("payments")
    .select("id, member_id, invoice_number, paid_at, method, amount_minor, currency, status", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId);

  if (range) query = query.gte("paid_at", range.fromInstant).lt("paid_at", range.toInstantExclusive);
  if (statuses && statuses.length > 0) query = query.in("status", statuses);

  const { data, error, count } = await query
    .order("paid_at", { ascending: false })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) throw new Error(`Failed to load payments: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) return { rows: [], total: count ?? 0 };

  const memberIds = [...new Set(rows.map((r) => r.member_id))];
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name")
    .in("id", memberIds);
  if (membersError) throw new Error(`Failed to load payments: ${membersError.message}`);

  const namesById = new Map(
    (members ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );

  return {
    rows: rows.map((r) => ({
      paymentId: r.id,
      invoiceNumber: r.invoice_number,
      memberName: namesById.get(r.member_id) ?? "Member",
      paidAt: r.paid_at,
      method: r.method,
      amountMinor: r.amount_minor,
      currency: r.currency,
      status: r.status,
    })),
    total: count ?? 0,
  };
}
