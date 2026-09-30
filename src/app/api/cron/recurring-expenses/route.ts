import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingTableError } from "@/core/db/missing-table";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { periodKeyFor, isWithinRecurringWindow } from "@/features/expenses/recurring-schedule";

type RecurringRow = {
  id: string;
  organization_id: string;
  branch_id: string;
  category: string;
  amount_minor: number;
  gst_enabled: boolean;
  gst_percent: number | null;
  currency: string;
  frequency: "weekly" | "monthly" | "yearly";
  start_date: string;
  end_date: string | null;
  vendor: string | null;
  description: string | null;
};

/**
 * Turns active `recurring_expenses` templates into real `expenses` rows —
 * the Phase 3 request's own caution ("do not automatically generate
 * financial transactions unless the implementation has a reliable
 * mechanism") answered by reusing the mechanism this app already has:
 * Vercel Cron, the same shared-secret/GET-handler shape as
 * `/api/cron/reminders`, not a new background process.
 *
 * Dedupe is structural, not a date match: `recurring_expense_dispatches`
 * (migration 0058) has a unique index on `(recurring_expense_id,
 * period_key)`, and a dispatch row is claimed (inserted) before its expense
 * is created — the exact `reminder_dispatches` shape (audit M-11). That is
 * what makes it safe to simply attempt every active, in-window recurring
 * expense on every daily run rather than needing "does today match the
 * start date's day of month" logic (which breaks on a start date of the
 * 31st in a 30-day month): the first run on or after a period begins
 * claims it, and every later run that period finds the claim already there
 * and does nothing.
 *
 * "Today" is each organization's own calendar date
 * (`organizations.default_timezone`), not the server's UTC one — the same
 * class of boundary bug P0.1 fixed for membership counts.
 */
async function handleGET(request: NextRequest) {
  if (!serverEnv.CRON_SECRET) {
    return NextResponse.json({ error: "Cron isn't configured on this deployment." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${serverEnv.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServiceClient();

  const { data: recurring, error: recurringError } = await supabase
    .from("recurring_expenses")
    .select(
      "id, organization_id, branch_id, category, amount_minor, gst_enabled, gst_percent, currency, frequency, start_date, end_date, vendor, description",
    )
    .eq("active", true);

  if (recurringError) {
    if (isMissingTableError(recurringError)) {
      return NextResponse.json({ skipped: "recurring_expenses table isn't present on this deployment yet." });
    }
    return NextResponse.json({ error: recurringError.message }, { status: 500 });
  }

  const rows = (recurring ?? []) as RecurringRow[];
  if (rows.length === 0) {
    return NextResponse.json({ generated: 0, skipped: 0, note: "No active recurring expenses." });
  }

  const orgIds = [...new Set(rows.map((r) => r.organization_id))];
  const { data: orgs, error: orgsError } = await supabase
    .from("organizations")
    .select("id, default_timezone")
    .in("id", orgIds);
  if (orgsError) {
    return NextResponse.json({ error: orgsError.message }, { status: 500 });
  }
  const timezoneByOrg = new Map((orgs ?? []).map((o) => [o.id, o.default_timezone]));

  let generated = 0;
  let skipped = 0;
  let failed = 0;
  const errors: { recurringExpenseId: string; error: string }[] = [];

  for (const r of rows) {
    try {
      const timeZone = timezoneByOrg.get(r.organization_id) ?? "Asia/Kolkata";
      const todayIso = todayIsoInTimeZone(timeZone);
      if (!isWithinRecurringWindow(r, todayIso)) {
        skipped += 1;
        continue;
      }

      const periodKey = periodKeyFor(r.frequency, todayIso);
      const claim = await supabase.from("recurring_expense_dispatches").insert({
        organization_id: r.organization_id,
        recurring_expense_id: r.id,
        period_key: periodKey,
        status: "generated",
      }).select("id").single();

      if (claim.error) {
        if (claim.error.code === "23505") {
          // Already generated for this period — the dedupe working, not a
          // problem.
          skipped += 1;
          continue;
        }
        if (isMissingTableError(claim.error)) {
          return NextResponse.json({ skipped: "recurring_expense_dispatches table isn't present on this deployment yet." });
        }
        throw new Error(claim.error.message);
      }

      const gstAmountMinor =
        r.gst_enabled && r.gst_percent !== null ? Math.round((r.amount_minor * r.gst_percent) / 100) : 0;

      const { data: expense, error: expenseError } = await supabase
        .from("expenses")
        .insert({
          organization_id: r.organization_id,
          branch_id: r.branch_id,
          category: r.category,
          amount_minor: r.amount_minor,
          gst_enabled: r.gst_enabled,
          gst_percent: r.gst_enabled ? r.gst_percent : null,
          gst_amount_minor: gstAmountMinor,
          total_amount_minor: r.amount_minor + gstAmountMinor,
          currency: r.currency,
          expense_date: todayIso,
          vendor: r.vendor,
          description: r.description,
          is_recurring_generated: true,
          recurring_expense_id: r.id,
        })
        .select("id")
        .single();

      if (expenseError || !expense) {
        await supabase
          .from("recurring_expense_dispatches")
          .update({ status: "failed", error_message: expenseError?.message ?? "unknown error" })
          .eq("id", claim.data.id);
        throw new Error(expenseError?.message ?? "Failed to create the expense row.");
      }

      await supabase
        .from("recurring_expense_dispatches")
        .update({ expense_id: expense.id })
        .eq("id", claim.data.id);

      generated += 1;
    } catch (err) {
      failed += 1;
      errors.push({ recurringExpenseId: r.id, error: err instanceof Error ? err.message : "Unknown error" });
    }
  }

  return NextResponse.json(
    { generated, skipped, failed, total: rows.length, errors },
    { status: failed > 0 ? 500 : 200 },
  );
}

export const GET = withApiMonitoring(handleGET);
