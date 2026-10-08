import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { addDaysIso, membershipCoverageEndDate, RECENTLY_EXPIRED_DISPLAY_DAYS } from "@/core/membership/status";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { formatMinorTrimmed } from "@/core/money/format";

type Client = SupabaseClient<Database>;

const formatMoney = formatMinorTrimmed;

// Exact counts also let us detect a response capped below our page size.
// Never turn missing/partial data into a plausible zero or partial total.
async function readAll<T>(
  query: (from: number, to: number) => PromiseLike<{ data: T[] | null; count: number | null; error: { message: string } | null }>,
  label: string,
): Promise<T[]> {
  const rows: T[] = [];
  let expected: number | null = null;
  for (;;) {
    const { data, count, error } = await query(rows.length, rows.length + 499);
    if (error) throw new Error(`Couldn't build the daily gym brief (${label}): ${error.message}`);
    if (!data || count === null || (expected !== null && count !== expected)) {
      throw new Error(`Couldn't build the daily gym brief: incomplete or changing ${label}.`);
    }
    expected = count;
    rows.push(...data);
    if (rows.length === count) return rows;
    if (!data.length || rows.length > count) throw new Error(`Couldn't build the daily gym brief: truncated ${label}.`);
  }
}

function exactCount(result: { count: number | null; error: { message: string } | null }, label: string): number {
  if (result.error) throw new Error(`Couldn't build the daily gym brief (${label}): ${result.error.message}`);
  if (result.count === null) throw new Error(`Couldn't build the daily gym brief: missing ${label} count.`);
  return result.count;
}

function sumMoney<T extends { currency: string }>(rows: T[], amount: (row: T) => number): number {
  return rows.reduce((sum, row) => {
    const minor = amount(row);
    // The app's accounting is INR-only. Refuse to combine currencies or
    // format invalid/unsafe amounts as real collections.
    if (row.currency !== "INR" || !Number.isSafeInteger(minor) || minor < 0 || !Number.isSafeInteger(sum + minor)) {
      throw new Error("Couldn't build the daily gym brief: invalid amount or unsupported currency.");
    }
    return sum + minor;
  }, 0);
}

function formatSummaryDate(localDate: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${localDate}T00:00:00.000Z`),
  );
}

export function buildYesterdaySummary(input: {
  collectionsMinor: number;
  paymentsReceived: number;
  newMembers: number;
  renewals: number;
  productSalesMinor: number;
  expensesMinor: number;
  refundsMinor?: number;
  newLeads: number;
  leadsConverted: number;
  currency?: string;
}): string {
  const lines: string[] = [];
  if (input.collectionsMinor > 0) lines.push(`💰 Collections: ${formatMoney(input.collectionsMinor, input.currency)}`);
  if (input.paymentsReceived > 0) lines.push(`💳 Payments received: ${input.paymentsReceived}`);
  if (input.refundsMinor && input.refundsMinor > 0) lines.push(`↩️ Refunds: ${formatMoney(input.refundsMinor, input.currency)}`);
  if (input.newMembers > 0) lines.push(`👤 New members: ${input.newMembers}`);
  if (input.renewals > 0) lines.push(`🔄 Membership renewals: ${input.renewals}`);
  if (input.productSalesMinor !== 0) lines.push(`🛍 Net product sales: ${formatMoney(input.productSalesMinor, input.currency)}`);
  if (input.expensesMinor > 0) lines.push(`💸 Expenses: ${formatMoney(input.expensesMinor, input.currency)}`);
  if (input.newLeads > 0) lines.push(`🎯 New leads: ${input.newLeads}`);
  if (input.leadsConverted > 0) lines.push(`✅ Leads converted: ${input.leadsConverted}`);
  return lines.length ? lines.join("\n") : "No major activity recorded yesterday.";
}

export type ExpiringMemberBrief = { name: string; phone: string | null; plan: string | null };

export function buildTodaySummary(input: {
  expiring: ExpiringMemberBrief[];
  expiredCount: number;
  leadFollowUps: number;
  lowInventory: number;
}): string {
  const sections: string[] = [];
  if (input.expiring.length > 0) {
    const shown = input.expiring.slice(0, 5).map((member) => {
      const phone = member.phone ? formatE164ForDisplay(member.phone) : "Phone unavailable";
      return `${member.name || "Unknown member"} — ${phone} — ${member.plan || "Plan unavailable"}`;
    });
    const hidden = input.expiring.length - shown.length;
    sections.push(
      [`⏳ Members expiring today: ${input.expiring.length}`, "", ...shown, ...(hidden > 0 ? [`+${hidden} more members`] : [])].join("\n"),
    );
  }
  if (input.expiredCount > 0) sections.push(`⚠️ Members already expired: ${input.expiredCount} (last ${RECENTLY_EXPIRED_DISPLAY_DAYS} days)`);
  if (input.leadFollowUps > 0) sections.push(`📞 Lead follow-ups due: ${input.leadFollowUps}`);
  if (input.lowInventory > 0) sections.push(`📦 Low inventory alerts: ${input.lowInventory}`);
  return sections.length ? sections.join("\n\n") : "✅ No important actions require your attention today.";
}

export async function buildDailyBrief(
  supabase: Client,
  input: { organizationId: string; localDate: string; timeZone: string },
): Promise<{ summaryDate: string; yesterdaySummary: string; todaySummary: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.localDate) ||
      !Number.isFinite(Date.parse(`${input.localDate}T00:00:00Z`)) ||
      new Date(`${input.localDate}T00:00:00Z`).toISOString().slice(0, 10) !== input.localDate) {
    throw new Error("Couldn't build the daily gym brief: invalid summary date.");
  }
  const yesterday = addDaysIso(input.localDate, -1);
  const yesterdayStart = startOfZonedDayUtcIso(yesterday, input.timeZone);
  const todayStart = startOfZonedDayUtcIso(input.localDate, input.timeZone);
  const yesterdayStartMs = Date.parse(yesterdayStart);
  const todayStartMs = Date.parse(todayStart);
  const wasYesterday = (instant: string) => {
    const timestamp = Date.parse(instant);
    return timestamp >= yesterdayStartMs && timestamp < todayStartMs;
  };
  const expiredCutoff = addDaysIso(input.localDate, -RECENTLY_EXPIRED_DISPLAY_DAYS);

  const [payments, refunds, legacyRefunds, members, terms, sales, expenses, newLeads, convertedLeads, followUps, lowStock, productRefunds] =
    await Promise.all([
      readAll((from, to) => supabase.from("payments")
        .select("amount_minor, currency", { count: "exact" })
        .eq("organization_id", input.organizationId).in("status", ["succeeded", "refunded"])
        .gte("paid_at", yesterdayStart).lt("paid_at", todayStart)
        .order("id").range(from, to), "collections"),
      readAll((from, to) => supabase.from("payments")
        .select("amount_minor, currency", { count: "exact" })
        .eq("organization_id", input.organizationId).eq("status", "refunded")
        .gte("refunded_at", yesterdayStart).lt("refunded_at", todayStart)
        .order("id").range(from, to), "refunds"),
      // Older refunded rows have no refund timestamp. Match the reports'
      // paid_at fallback, without counting modern refunds twice.
      readAll((from, to) => supabase.from("payments")
        .select("amount_minor, currency", { count: "exact" })
        .eq("organization_id", input.organizationId).eq("status", "refunded").is("refunded_at", null)
        .gte("paid_at", yesterdayStart).lt("paid_at", todayStart)
        .order("id").range(from, to), "legacy refunds"),
      readAll((from, to) => supabase.from("members")
        .select("id, first_name, last_name, phone_e164, status, created_at", { count: "exact" })
        .eq("organization_id", input.organizationId).is("deleted_at", null)
        .order("id").range(from, to), "members"),
      // Full timelines are necessary for same-day renewals, continuous
      // coverage and members with several plan groups. A date-only scan
      // cannot tell whether an old term is still an outstanding action.
      readAll((from, to) => supabase.from("member_subscriptions")
        .select("id, member_id, group_id, start_date, end_date, status, plan_name_snapshot, created_at", { count: "exact" })
        .eq("organization_id", input.organizationId).is("deleted_at", null)
        .order("id").range(from, to), "membership history"),
      readAll((from, to) => supabase.from("inventory_sales")
        .select("final_amount_minor, currency", { count: "exact" })
        .eq("organization_id", input.organizationId).eq("sale_date", yesterday)
        .order("id").range(from, to), "product sales"),
      readAll((from, to) => supabase.from("expenses")
        .select("total_amount_minor, currency", { count: "exact" })
        .eq("organization_id", input.organizationId).eq("expense_date", yesterday)
        .order("id").range(from, to), "expenses"),
      supabase.from("leads").select("id", { count: "exact", head: true })
        .eq("organization_id", input.organizationId).gte("created_at", yesterdayStart).lt("created_at", todayStart),
      supabase.from("leads").select("id", { count: "exact", head: true })
        .eq("organization_id", input.organizationId).gte("converted_at", yesterdayStart).lt("converted_at", todayStart),
      supabase.from("leads").select("id", { count: "exact", head: true })
        .eq("organization_id", input.organizationId).lte("follow_up_date", input.localDate)
        .is("follow_up_completed_at", null).not("status", "in", "(converted,lost)"),
      readAll((from, to) => supabase.from("inventory_products")
        .select("current_stock, low_stock_threshold", { count: "exact" })
        .eq("organization_id", input.organizationId).eq("status", "active").is("deleted_at", null)
        .order("id").range(from, to), "inventory"),
      readAll((from, to) => supabase.from("inventory_returns").select("refund_amount_minor,currency", { count: "exact" }).eq("organization_id", input.organizationId).eq("return_date", yesterday).order("id").range(from, to), "product refunds"),
    ]);

  const memberById = new Map(members.map((member) => [member.id, member]));
  const termsByMember = new Map<string, typeof terms>();
  const termsByTrack = new Map<string, typeof terms>();
  for (const term of terms) {
    const memberTerms = termsByMember.get(term.member_id) ?? [];
    memberTerms.push(term);
    termsByMember.set(term.member_id, memberTerms);
    const key = `${term.member_id}:${term.group_id}`;
    const trackTerms = termsByTrack.get(key) ?? [];
    trackTerms.push(term);
    termsByTrack.set(key, trackTerms);
  }

  // Count renewals booked yesterday (including future-starting bookings),
  // once per new term. Earlier same-day terms count as history too; buying
  // a first membership in another plan group is not a renewal.
  const renewalCount = terms.filter((term) =>
    term.status !== "cancelled" && memberById.has(term.member_id) &&
    wasYesterday(term.created_at) &&
    (termsByTrack.get(`${term.member_id}:${term.group_id}`) ?? []).some((prior) =>
      prior.id !== term.id && prior.start_date < term.start_date && Date.parse(prior.created_at) <= Date.parse(term.created_at),
    ),
  ).length;

  // One member can have several memberships expiring today. Keep the
  // member count unique and show all of their expiring plan names.
  const expiringByMember = new Map<string, string[]>();
  for (const term of terms) {
    const member = memberById.get(term.member_id);
    if (!member || member.status !== "active" || term.status !== "active" ||
        term.start_date > input.localDate || term.end_date !== input.localDate) continue;
    const track = termsByTrack.get(`${term.member_id}:${term.group_id}`) ?? [];
    if (membershipCoverageEndDate(track, input.localDate) !== input.localDate) continue;
    const plans = expiringByMember.get(term.member_id) ?? [];
    plans.push(term.plan_name_snapshot || "Plan unavailable");
    expiringByMember.set(term.member_id, plans);
  }

  let expiredCount = 0;
  for (const [memberId, memberTerms] of termsByMember) {
    if (memberById.get(memberId)?.status !== "active") continue;
    // Frozen memberships remain paused even after their stored end date.
    // A live or already-booked renewal means this member needn't be chased.
    if (memberTerms.some((term) => term.status === "frozen" ||
        (term.status === "active" && term.end_date >= input.localDate))) continue;
    if (memberTerms.some((term) => ["active", "expired"].includes(term.status) &&
        term.end_date >= expiredCutoff && term.end_date < input.localDate)) expiredCount += 1;
  }

  return {
    summaryDate: formatSummaryDate(input.localDate),
    yesterdaySummary: buildYesterdaySummary({
      collectionsMinor: sumMoney(payments, (row) => row.amount_minor),
      paymentsReceived: payments.length,
      refundsMinor: sumMoney([...refunds, ...legacyRefunds], (row) => row.amount_minor),
      newMembers: members.filter((member) => wasYesterday(member.created_at)).length,
      renewals: renewalCount,
      productSalesMinor: sumMoney(sales, (row) => row.final_amount_minor) - sumMoney(productRefunds, (row) => row.refund_amount_minor),
      expensesMinor: sumMoney(expenses, (row) => row.total_amount_minor),
      newLeads: exactCount(newLeads, "new leads"),
      leadsConverted: exactCount(convertedLeads, "converted leads"),
    }),
    todaySummary: buildTodaySummary({
      expiring: [...expiringByMember].sort(([a], [b]) => a.localeCompare(b)).map(([memberId, plans]) => {
        const member = memberById.get(memberId)!;
        return {
          name: [member.first_name, member.last_name].filter(Boolean).join(" ") || "Unknown member",
          phone: member.phone_e164,
          plan: [...new Set(plans)].sort().join(", "),
        };
      }),
      expiredCount,
      leadFollowUps: exactCount(followUps, "lead follow-ups"),
      lowInventory: lowStock.filter((product) => product.current_stock <= product.low_stock_threshold).length,
    }),
  };
}
