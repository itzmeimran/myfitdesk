import { formatMinor } from "@/core/money/format";
import type { FinancialReport, Insight } from "./types";

/**
 * Plain-language observations, derived strictly from what the report
 * already contains.
 *
 * Two rules govern everything here, both from the feature brief:
 *
 *  1. **Never state a conclusion the data does not support.** Every insight
 *     below is guarded by the condition that makes it true — a percentage
 *     is only quoted when the previous period was non-zero, a "highest
 *     month" only when there is more than one bucket to be highest among,
 *     a share only when there is a total to take a share of.
 *  2. **Never imply profit from revenue alone.** A gym that has recorded no
 *     expenses has no profit figure worth saying out loud — its
 *     `profitability.netProfitMinor` would just equal revenue, which reads
 *     as "you kept all of this" and isn't true. Revenue-only insights keep
 *     saying *collected* or *recorded revenue*, never "earned", "made" or
 *     "profit". Profit/expense language below is gated on `expenses.
 *     transactions > 0` or `product !== null` — genuine data from the
 *     Expenses/Inventory modules, not a derived number with nothing behind
 *     it (migration 0058).
 *
 * Insights are ordered by how much they tell an owner they did not already
 * read off a card, and capped, so the section stays a short read rather
 * than a second dashboard.
 */

const MAX_INSIGHTS = 6;

/** A change this small is noise on a month's takings, not a trend worth a
 * sentence. */
const MATERIAL_CHANGE_PERCENT = 1;

function pct(value: number): string {
  const rounded = Math.abs(value) >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded}%`;
}

function share(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

/** Lower number = more worth an owner's attention. Money still owed and the
 * bottom line outrank restating a share the cards already show, so a busy
 * report cannot crowd them out of the capped list. */
const INSIGHT_PRIORITY: Record<string, number> = {
  receivables: 0,
  pending: 0,
  "net-profit": 1,
  "revenue-change": 1,
  "expense-change": 2,
  "gst-collected": 2,
  "product-sales": 3,
  "product-discounts": 3,
  "platform-costs": 3,
};
const DEFAULT_PRIORITY = 4;

/** Keeps the MAX_INSIGHTS most important, in their original reading order. */
function pickInsights(insights: Insight[]): Insight[] {
  if (insights.length <= MAX_INSIGHTS) return insights;
  const keep = new Set(
    insights
      .map((insight, index) => ({ insight, index }))
      .sort(
        (a, b) =>
          (INSIGHT_PRIORITY[a.insight.id] ?? DEFAULT_PRIORITY) -
            (INSIGHT_PRIORITY[b.insight.id] ?? DEFAULT_PRIORITY) || a.index - b.index,
      )
      .slice(0, MAX_INSIGHTS)
      .map((entry) => entry.insight),
  );
  return insights.filter((insight) => keep.has(insight));
}

export function buildInsights(
  report: FinancialReport,
  branchNames: Map<string, string>,
): Insight[] {
  const insights: Insight[] = [];
  const money = (minor: number) => formatMinor(minor, report.currency);
  const { revenue, membership, product, expenses, profitability, period, trend, sources, methods, plans, statuses } =
    report;
  // Genuine signal that this gym actually uses Expenses/Inventory, not just
  // a derived number with a real expense behind it — see rule 2 above.
  const hasCostData = expenses.transactions > 0 || product !== null || (profitability.inventoryLossMinor ?? 0) > 0;

  if (!report.hasData) return insights;

  // --- period-over-period revenue -------------------------------------
  const comparison = revenue.comparison;
  if (comparison.percentChange !== null && Math.abs(comparison.percentChange) >= MATERIAL_CHANGE_PERCENT) {
    const up = comparison.direction === "up";
    insights.push({
      id: "revenue-change",
      tone: up ? "positive" : "negative",
      text: `Recorded revenue ${up ? "increased" : "decreased"} by ${pct(
        comparison.percentChange,
      )} (${money(Math.abs(comparison.differenceMinor))}) compared with ${period.previous.label}.`,
    });
  } else if (comparison.previousMinor === 0 && revenue.totalMinor > 0) {
    insights.push({
      id: "revenue-first",
      tone: "neutral",
      text: `${period.previous.label} recorded no payments, so there is no percentage to compare ${money(
        revenue.totalMinor,
      )} against yet.`,
    });
  }

  // --- membership contribution ----------------------------------------
  if (membership && revenue.totalMinor > 0 && membership.revenueMinor > 0) {
    const membershipShare = membership.revenueMinor / revenue.totalMinor;
    insights.push({
      id: "membership-share",
      tone: "neutral",
      text: `Memberships contributed ${share(membershipShare)} of recorded revenue (${money(
        membership.revenueMinor,
      )}).`,
    });

    const split = membership.newRevenueMinor + membership.renewalRevenueMinor;
    if (split > 0) {
      const renewalShare = membership.renewalRevenueMinor / split;
      const leaningRenewal = renewalShare >= 0.5;
      insights.push({
        id: "renewal-mix",
        tone: "neutral",
        text: leaningRenewal
          ? `Renewals made up ${share(renewalShare)} of membership revenue — most of this period's income came from members you already had.`
          : `New members made up ${share(1 - renewalShare)} of membership revenue — most of this period's income came from acquisition rather than retention.`,
      });
    }
  }

  // --- average transaction value --------------------------------------
  const avgComparison = revenue.averageComparison;
  if (
    avgComparison.percentChange !== null &&
    Math.abs(avgComparison.percentChange) >= MATERIAL_CHANGE_PERCENT &&
    revenue.transactions > 0
  ) {
    const up = avgComparison.direction === "up";
    insights.push({
      id: "average-change",
      tone: up ? "positive" : "negative",
      text: `Average revenue per transaction ${up ? "rose" : "fell"} to ${money(
        revenue.averageMinor,
      )}, ${pct(Math.abs(avgComparison.percentChange))} ${up ? "above" : "below"} ${period.previous.label}.`,
    });
  }

  // --- best bucket ------------------------------------------------------
  // Only worth saying when there is a field to be best in, and when that
  // bucket genuinely stands out rather than being one of several ties.
  const earning = trend.filter((t) => t.revenueMinor > 0);
  if (earning.length >= 3) {
    const best = earning.reduce((top, t) => (t.revenueMinor > top.revenueMinor ? t : top));
    const ties = earning.filter((t) => t.revenueMinor === best.revenueMinor).length;
    if (ties === 1) {
      insights.push({
        id: "best-bucket",
        tone: "positive",
        text: `Your strongest ${
          period.granularity === "month" ? "month" : period.granularity === "week" ? "week" : "day"
        } in ${period.label} was ${best.fullLabel}, at ${money(best.revenueMinor)}.`,
      });
    }
  }

  // --- top plan ---------------------------------------------------------
  if (plans.length >= 2 && plans[0].amountMinor > 0) {
    insights.push({
      id: "top-plan",
      tone: "neutral",
      text: `${plans[0].label} was your highest-earning plan, at ${money(
        plans[0].amountMinor,
      )} (${share(plans[0].share)} of membership revenue).`,
    });
  }

  // --- payment method ---------------------------------------------------
  if (methods.length >= 2 && methods[0].share >= 0.5) {
    insights.push({
      id: "top-method",
      tone: "neutral",
      text: `${share(methods[0].share)} of collected revenue came in by ${methods[0].label.toLowerCase()}.`,
    });
  }

  // --- money still waiting ---------------------------------------------
  const pending = statuses.find((s) => s.key === "pending_confirmation");
  if (pending && pending.count > 0) {
    insights.push({
      id: "pending",
      tone: "negative",
      text: `${money(pending.amountMinor)} across ${pending.count} payment${
        pending.count === 1 ? "" : "s"
      } is still waiting for confirmation and is not counted in the totals above.`,
    });
  }

  // --- sold but not yet paid ---------------------------------------------
  // Revenue only counts money that has landed, so a "pay later" or part-paid
  // sale is invisible there until it is collected — this is where it shows.
  const receivables = report.receivables;
  if (receivables && receivables.balanceDueMinor > 0) {
    insights.push({
      id: "receivables",
      tone: "negative",
      text: `${money(receivables.balanceDueMinor)} is still unpaid on ${receivables.termsWithBalance} of the ${
        receivables.termsSold
      } membership${receivables.termsSold === 1 ? "" : "s"} that started in ${period.label} (${money(
        receivables.collectedMinor,
      )} of ${money(receivables.soldMinor)} collected so far).`,
    });
  }

  // --- branch concentration --------------------------------------------
  const branches = report.branches.filter((b) => b.amountMinor > 0);
  if (report.scope.isAllBranches && branches.length >= 2) {
    const top = branches[0];
    insights.push({
      id: "top-branch",
      tone: "neutral",
      text: `${branchNames.get(top.id) ?? top.label} brought in ${share(
        top.share,
      )} of revenue across your branches.`,
    });
  }

  // --- other (non-membership) revenue -----------------------------------
  const other = sources.find((s) => s.key === "other");
  if (other && other.amountMinor > 0 && revenue.totalMinor > 0) {
    insights.push({
      id: "other-revenue",
      tone: "neutral",
      text: `${money(other.amountMinor)} came from payments not tied to a membership (${share(
        other.share,
      )} of recorded revenue).`,
    });
  }

  // --- product sales / COGS ---------------------------------------------
  if (product && product.transactions > 0) {
    insights.push({
      id: "product-sales",
      tone: product.grossProfitMinor >= 0 ? "positive" : "negative",
      text: `Product sales brought in ${money(product.revenueMinor)} across ${product.transactions} sale${
        product.transactions === 1 ? "" : "s"
      }, at a gross profit of ${money(product.grossProfitMinor)} after ${money(product.cogsMinor)} in cost of goods.`,
    });
    if (product.discountMinor > 0) {
      insights.push({
        id: "product-discounts",
        tone: "neutral",
        text: `${money(product.discountMinor)} in discounts was given on product sales this period.`,
      });
    }
  }

  // --- expense change -----------------------------------------------------
  const expenseComparison = expenses.comparison;
  if (
    expenses.transactions > 0 &&
    expenseComparison.percentChange !== null &&
    Math.abs(expenseComparison.percentChange) >= MATERIAL_CHANGE_PERCENT
  ) {
    const up = expenseComparison.direction === "up";
    insights.push({
      id: "expense-change",
      tone: up ? "negative" : "positive",
      text: `Operating expenses ${up ? "rose" : "fell"} by ${pct(expenseComparison.percentChange)} (${money(
        Math.abs(expenseComparison.differenceMinor),
      )}) compared with ${period.previous.label}.`,
    });
  }

  // --- top expense category ----------------------------------------------
  if (expenses.byCategory.length >= 1 && expenses.byCategory[0].amountMinor > 0) {
    const top = expenses.byCategory[0];
    insights.push({
      id: "top-expense-category",
      tone: "neutral",
      text: `${top.label} was your largest expense category, at ${money(top.amountMinor)} (${share(
        top.share,
      )} of recorded expenses).`,
    });
  }

  // --- net profit ----------------------------------------------------------
  // Only when there is genuine cost data behind it (see hasCostData above) —
  // otherwise this would just restate revenue as if nothing had been spent.
  if (hasCostData && revenue.totalMinor > 0) {
    insights.push({
      id: "net-profit",
      tone: profitability.netProfitMinor >= 0 ? "positive" : "negative",
      text:
        profitability.netProfitMinor >= 0
          ? `After cost of goods and operating expenses, net profit for ${period.label} was ${money(
              profitability.netProfitMinor,
            )}${
              profitability.netComparison.percentChange !== null &&
              Math.abs(profitability.netComparison.percentChange) >= MATERIAL_CHANGE_PERCENT
                ? `, ${profitability.netComparison.direction === "up" ? "up" : "down"} ${pct(
                    Math.abs(profitability.netComparison.percentChange),
                  )} on ${period.previous.label}`
                : ""
            }.`
          : `Operating expenses and cost of goods exceeded revenue for ${period.label} by ${money(
              Math.abs(profitability.netProfitMinor),
            )}.`,
    });
  }

  // --- GST collected --------------------------------------------------------
  if (report.gst.collectedMinor > 0) {
    insights.push({
      id: "gst-collected",
      tone: "neutral",
      text:
        report.gst.paidMinor > 0
          ? `${money(report.gst.collectedMinor)} collected this period is GST, not income. After ${money(
              report.gst.paidMinor,
            )} of GST paid on purchases and expenses, ${money(Math.abs(report.gst.netMinor))} is ${
              report.gst.netMinor >= 0 ? "payable" : "recoverable"
            }.`
          : `${money(report.gst.collectedMinor)} of the revenue recorded this period is GST, not income — kept separate from the figures above.`,
    });
  }

  // --- what MyFitDesk itself cost -----------------------------------------
  if (report.platformCosts && report.platformCosts.totalMinor > 0) {
    insights.push({
      id: "platform-costs",
      tone: "neutral",
      text: `${money(report.platformCosts.totalMinor)} was paid to MyFitDesk this period (subscription and WhatsApp credits). It is not deducted from profit above — record it as an expense if you want it to be.`,
    });
  }

  return pickInsights(insights);
}
