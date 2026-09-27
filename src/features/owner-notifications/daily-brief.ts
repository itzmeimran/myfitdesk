import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { addDaysIso } from "@/core/membership/status";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { formatE164ForDisplay } from "@/core/phone/normalize";
import { findRenewedTermKeys } from "@/features/subscriptions/renewed-members";

type Client = SupabaseClient<Database>;

function formatMoney(minor: number, currency = "INR"): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(minor / 100);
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
  newLeads: number;
  leadsConverted: number;
  currency?: string;
}): string {
  const lines: string[] = [];
  if (input.collectionsMinor > 0) lines.push(`💰 Collections: ${formatMoney(input.collectionsMinor, input.currency)}`);
  if (input.paymentsReceived > 0) lines.push(`💳 Payments received: ${input.paymentsReceived}`);
  if (input.newMembers > 0) lines.push(`👤 New members: ${input.newMembers}`);
  if (input.renewals > 0) lines.push(`🔄 Membership renewals: ${input.renewals}`);
  if (input.productSalesMinor > 0) lines.push(`🛍 Product sales: ${formatMoney(input.productSalesMinor, input.currency)}`);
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
      [`⏳ Memberships expiring today: ${input.expiring.length}`, "", ...shown, ...(hidden > 0 ? [`+${hidden} more members`] : [])].join("\n"),
    );
  }
  if (input.expiredCount > 0) sections.push(`⚠️ Members already expired: ${input.expiredCount}`);
  if (input.leadFollowUps > 0) sections.push(`📞 Lead follow-ups due: ${input.leadFollowUps}`);
  if (input.lowInventory > 0) sections.push(`📦 Low inventory alerts: ${input.lowInventory}`);
  return sections.length ? sections.join("\n\n") : "✅ No important actions require your attention today.";
}

export async function buildDailyBrief(
  supabase: Client,
  input: { organizationId: string; localDate: string; timeZone: string },
): Promise<{ summaryDate: string; yesterdaySummary: string; todaySummary: string }> {
  const yesterday = addDaysIso(input.localDate, -1);
  const yesterdayStart = startOfZonedDayUtcIso(yesterday, input.timeZone);
  const todayStart = startOfZonedDayUtcIso(input.localDate, input.timeZone);
  const expiredCutoff = addDaysIso(input.localDate, -30);

  const [payments, members, createdTerms, sales, expenses, newLeads, convertedLeads, expiring, expired, followUps, lowStock] =
    await Promise.all([
      supabase
        .from("payments")
        .select("amount_minor")
        .eq("organization_id", input.organizationId)
        .eq("status", "succeeded")
        .gte("paid_at", yesterdayStart)
        .lt("paid_at", todayStart),
      supabase
        .from("members")
        .select("id", { count: "exact" })
        .eq("organization_id", input.organizationId)
        .is("deleted_at", null)
        .gte("created_at", yesterdayStart)
        .lt("created_at", todayStart),
      supabase
        .from("member_subscriptions")
        .select("id, member_id, group_id, created_at")
        .eq("organization_id", input.organizationId)
        .is("deleted_at", null)
        .gte("created_at", yesterdayStart)
        .lt("created_at", todayStart),
      supabase
        .from("inventory_sales")
        .select("final_amount_minor")
        .eq("organization_id", input.organizationId)
        .eq("sale_date", yesterday),
      supabase
        .from("expenses")
        .select("total_amount_minor")
        .eq("organization_id", input.organizationId)
        .eq("expense_date", yesterday),
      supabase
        .from("leads")
        .select("id", { count: "exact" })
        .eq("organization_id", input.organizationId)
        .gte("created_at", yesterdayStart)
        .lt("created_at", todayStart),
      supabase
        .from("leads")
        .select("id", { count: "exact" })
        .eq("organization_id", input.organizationId)
        .gte("converted_at", yesterdayStart)
        .lt("converted_at", todayStart),
      supabase
        .from("member_subscriptions")
        .select("member_id, group_id, end_date, plan_name_snapshot")
        .eq("organization_id", input.organizationId)
        .is("deleted_at", null)
        .in("status", ["active", "frozen"])
        .eq("end_date", input.localDate),
      supabase
        .from("member_subscriptions")
        .select("member_id, group_id, end_date")
        .eq("organization_id", input.organizationId)
        .is("deleted_at", null)
        .in("status", ["active", "frozen", "expired"])
        .gte("end_date", expiredCutoff)
        .lt("end_date", input.localDate),
      supabase
        .from("leads")
        .select("id", { count: "exact" })
        .eq("organization_id", input.organizationId)
        .lte("follow_up_date", input.localDate)
        .is("follow_up_completed_at", null)
        .not("status", "in", "(converted,lost)"),
      supabase
        .from("inventory_products")
        .select("id, current_stock, low_stock_threshold")
        .eq("organization_id", input.organizationId)
        .eq("status", "active")
        .is("deleted_at", null),
    ]);

  const results = [payments, members, createdTerms, sales, expenses, newLeads, convertedLeads, expiring, expired, followUps, lowStock];
  const failed = results.find((result) => result.error);
  if (failed?.error) throw new Error(`Couldn't build the daily gym brief: ${failed.error.message}`);

  let renewalCount = 0;
  if ((createdTerms.data ?? []).length > 0) {
    const memberIds = [...new Set((createdTerms.data ?? []).map((term) => term.member_id))];
    const { data: priorTerms, error } = await supabase
      .from("member_subscriptions")
      .select("member_id, group_id, created_at")
      .eq("organization_id", input.organizationId)
      .is("deleted_at", null)
      .in("member_id", memberIds)
      .lt("created_at", yesterdayStart);
    if (error) throw new Error(`Couldn't classify daily renewals: ${error.message}`);
    const priorTracks = new Set((priorTerms ?? []).map((term) => `${term.member_id}:${term.group_id}`));
    renewalCount = (createdTerms.data ?? []).filter((term) => priorTracks.has(`${term.member_id}:${term.group_id}`)).length;
  }

  const expiringRows = expiring.data ?? [];
  const expiredRows = expired.data ?? [];
  const [renewedExpiring, renewedExpired] = await Promise.all([
    findRenewedTermKeys(supabase, input.organizationId, expiringRows),
    findRenewedTermKeys(supabase, input.organizationId, expiredRows),
  ]);
  const genuineExpiring = expiringRows.filter(
    (term) => !renewedExpiring.has(`${term.member_id}:${term.group_id}`),
  );
  const genuineExpired = expiredRows.filter(
    (term) => !renewedExpired.has(`${term.member_id}:${term.group_id}`),
  );
  const memberIds = [...new Set(genuineExpiring.map((term) => term.member_id))];
  const { data: expiringMembers, error: expiringMembersError } = memberIds.length
    ? await supabase
        .from("members")
        .select("id, first_name, last_name, phone_e164")
        .eq("organization_id", input.organizationId)
        .is("deleted_at", null)
        .in("id", memberIds)
    : { data: [], error: null };
  if (expiringMembersError) throw new Error(`Couldn't load expiring members: ${expiringMembersError.message}`);
  const memberById = new Map((expiringMembers ?? []).map((member) => [member.id, member]));

  const collectionsMinor = (payments.data ?? []).reduce((sum, row) => sum + row.amount_minor, 0);
  const productSalesMinor = (sales.data ?? []).reduce((sum, row) => sum + row.final_amount_minor, 0);
  const expensesMinor = (expenses.data ?? []).reduce((sum, row) => sum + row.total_amount_minor, 0);

  return {
    summaryDate: formatSummaryDate(input.localDate),
    yesterdaySummary: buildYesterdaySummary({
      collectionsMinor,
      paymentsReceived: payments.data?.length ?? 0,
      newMembers: members.count ?? 0,
      renewals: renewalCount,
      productSalesMinor,
      expensesMinor,
      newLeads: newLeads.count ?? 0,
      leadsConverted: convertedLeads.count ?? 0,
    }),
    todaySummary: buildTodaySummary({
      expiring: genuineExpiring.map((term) => {
        const member = memberById.get(term.member_id);
        return {
          name: member ? [member.first_name, member.last_name].filter(Boolean).join(" ") : "Unknown member",
          phone: member?.phone_e164 ?? null,
          plan: term.plan_name_snapshot,
        };
      }),
      expiredCount: new Set(genuineExpired.map((term) => term.member_id)).size,
      leadFollowUps: followUps.count ?? 0,
      lowInventory: (lowStock.data ?? []).filter((product) => product.current_stock <= product.low_stock_threshold).length,
    }),
  };
}
