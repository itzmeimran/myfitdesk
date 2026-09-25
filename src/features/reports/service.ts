import "server-only";
import { getSessionContext, type SessionContext } from "@/core/auth/get-session-context";
import { canSeeFinancialReports } from "@/core/auth/permissions";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { PERIOD_KINDS, resolvePeriod, type PeriodKind, type WeekStart } from "./period";
import { getFinancialReport } from "./queries";
import type { FinancialReport } from "./types";

/**
 * The one entry point that turns URL/form parameters into a report.
 *
 * The page, the period-change Server Action and the CSV route all go
 * through here, so the authorization check, the scope resolution and the
 * period parsing cannot drift apart between them — the class of bug where a
 * screen is gated but the export route it links to is not.
 */

export type ReportParams = {
  branch?: string;
  period?: string;
  start?: string;
  end?: string;
  /** "branch" (default) or "all" — consolidated across every branch this
   * user can see. Ignored for a single-branch gym. */
  scope?: string;
};

export type ReportRequest = {
  ctx: SessionContext;
  report: FinancialReport;
  /** Echo of what was actually applied, so the controls can render the
   * resolved state rather than the raw (possibly invalid) input. */
  applied: {
    periodKind: PeriodKind;
    startDate: string;
    endDate: string;
    scope: "branch" | "all";
    branchId: string | null;
  };
};

export class ReportAccessError extends Error {}

function parsePeriodKind(value: string | undefined): PeriodKind {
  return (PERIOD_KINDS as readonly string[]).includes(value ?? "")
    ? (value as PeriodKind)
    : "month";
}

/**
 * Loads a report for the signed-in user.
 *
 * Owner-only, matching `canSeeFinancialReports` (P0.2): aggregate takings
 * are not something staff or trainers may see. RLS is still the real
 * boundary — a staff token reading `payments` directly gets only rows they
 * recorded (migration 0025) — but this check is what stops the page
 * assembling a partial total and presenting it as the gym's income.
 */
export async function loadFinancialReport(params: ReportParams): Promise<ReportRequest> {
  const ctx = await getSessionContext(params.branch);

  if (!canSeeFinancialReports(ctx.role)) {
    throw new ReportAccessError("Financial reports are visible to the gym owner only.");
  }

  // Consolidated scope spans every branch this user can see, *including
  // archived ones* — an archived branch still holds the payments it took
  // while it was open, and dropping them would quietly under-report the
  // gym's own history. Only the single-branch scope is limited to the
  // active working branch, because that is what the rest of the app scopes
  // to.
  const visibleBranches = ctx.branches;
  const multiBranch = visibleBranches.length > 1;
  const scope: "branch" | "all" = multiBranch && params.scope === "all" ? "all" : "branch";

  const selected = ctx.currentBranch;
  const branches =
    scope === "all"
      ? visibleBranches.map((b) => ({ id: b.id, name: b.name }))
      : selected
        ? [{ id: selected.id, name: selected.name }]
        : [];

  // Branch timezones are independently editable, so a consolidated report
  // has no single "gym day" to bucket by. It uses the organization default
  // — stated on the page, not silently assumed — while a single-branch
  // report uses that branch's own zone, matching every other screen.
  const timeZone =
    scope === "all"
      ? ctx.organization.default_timezone
      : (selected?.timezone ?? ctx.organization.default_timezone);

  const period = resolvePeriod(parsePeriodKind(params.period), timeZone, {
    start: params.start,
    end: params.end,
  });

  const supabase = await createClient();
  const report = await withTransientRetry(
    supabase,
    (client) =>
      getFinancialReport(client, {
        organizationId: ctx.organization.id,
        gymName: ctx.organization.name,
        currency: ctx.organization.default_currency,
        timeZone,
        weekStart: (ctx.organization.week_start ?? "Monday") as WeekStart,
        period,
        branches,
        scopeLabel: scope === "all" ? "All branches" : (selected?.name ?? "No branch"),
        isAllBranches: scope === "all",
      }),
    "reports: getFinancialReport",
  );

  return {
    ctx,
    report,
    applied: {
      periodKind: period.kind,
      startDate: period.startDate,
      endDate: period.endDate,
      scope,
      branchId: selected?.id ?? null,
    },
  };
}
