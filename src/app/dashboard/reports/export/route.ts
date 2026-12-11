import { recordGymDownload } from "@/core/auth/gym-downloads";
import { getSessionContext } from "@/core/auth/get-session-context";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import type { NextRequest } from "next/server";
import { formatMinor } from "@/core/money/format";
import { formatShare } from "@/features/reports/format";
import { loadFinancialReport, ReportAccessError } from "@/features/reports/service";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { createClient } from "@/core/db/server-client";
import { findCategory, resolveReport } from "@/features/financial-reports/catalog";
import { getReportView } from "@/features/financial-reports/service";

/**
 * CSV of the underlying tabular figures behind the Financial Reports page.
 *
 * Goes through `loadFinancialReport`, the same entry point the page uses,
 * so this route re-runs the owner-only check and the branch scoping rather
 * than trusting that whoever linked here was already allowed — a gated
 * screen whose export route is open is a familiar way to leak a number.
 *
 * Deliberately free of database identifiers: every row is a label, a count
 * and an amount. Member names, payment ids and subscription ids are not in
 * the report object and are not added here.
 */

function csvCell(value: string | number): string {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function section(title: string, head: string[], rows: (string | number)[][]): string[] {
  return [
    "",
    csvCell(title),
    head.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(",")),
  ];
}

async function handleGET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;

  let loaded;
  try {
    loaded = await loadFinancialReport({
      branch: sp.get("branch") ?? undefined,
      period: sp.get("period") ?? undefined,
      start: sp.get("start") ?? undefined,
      end: sp.get("end") ?? undefined,
      scope: sp.get("scope") ?? undefined,
    });
  } catch (error) {
    if (error instanceof ReportAccessError) {
      return new Response(error.message, { status: 403 });
    }
    throw error;
  }

  const { ctx, report } = loaded;

  if (sp.get("format") === "pdf") {
    if (sp.get("report") && sp.get("report") !== "revenue-report") {
      return new Response("PDF download is available for Revenue Report only.", { status: 400 });
    }
    const { reportPdfBytes, fileNameFor } = await import("@/features/reports/report-pdf");
    return new Response(await reportPdfBytes(report), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileNameFor(report)}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const money = (minor: number) => formatMinor(minor, report.currency);

  // One of the 18 category reports — a smaller, single-table export built
  // from the same `getReportView` the page renders, rather than the whole
  // `FinancialReport`. `pageSize` is large deliberately: a CSV export means
  // "give me everything", not just the page currently on screen.
  const reportId = sp.get("report");
  if (reportId && reportId !== "revenue-report") {
    const category = findCategory(sp.get("cat"));
    const activeReport = resolveReport(category, reportId);
    const supabase = await createClient();
    const gymId = ctx.currentBranch?.gym_id ?? ctx.branches[0]?.gym_id ?? null;

    const view = await getReportView(supabase, {
      reportId: activeReport.id,
      organizationId: ctx.organization.id,
      branchId: ctx.currentBranch?.id ?? null,
      branchName: ctx.currentBranch?.name ?? "",
      branches: ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name, timezone: b.timezone })),
      gymId,
      timeZone: report.timeZone,
      currency: report.currency,
      period: report.period,
      todayIso: todayIsoInTimeZone(report.timeZone),
      report,
      page: 1,
      pageSize: 5000,
    });

    const reportLines: string[] = [
      csvCell(`${report.gymName} — ${view.name}`),
      [csvCell("Period"), csvCell(report.period.label)].join(","),
      [csvCell("Date range"), csvCell(`${report.period.startDate} to ${report.period.endDate}`)].join(","),
      [csvCell("Scope"), csvCell(report.scope.label)].join(","),
      [csvCell("Timezone"), csvCell(report.timeZone)].join(","),
      [csvCell("Generated"), csvCell(report.generatedAt)].join(","),
    ];
    reportLines.push(...section("Summary", ["Metric", "Value"], view.kpis.map((k) => [k.label, k.value])));
    if (view.table.columns.length > 0 && view.table.rows.length > 0) {
      reportLines.push(
        ...section(
          view.table.title,
          view.table.columns.map((c) => c.label),
          view.table.rows.map((row) => view.table.columns.map((c) => row[c.key] ?? "")),
        ),
      );
    }

    const slug = report.gymName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
    const reportSlug = activeReport.id;
    const filename = `${slug || "gym"}-${reportSlug}-${report.period.startDate}-to-${report.period.endDate}.csv`;

    return new Response(`﻿${reportLines.join("\n")}\n`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const lines: string[] = [
    csvCell(`${report.gymName} — financial report`),
    [csvCell("Period"), csvCell(report.period.label)].join(","),
    [
      csvCell("Date range"),
      csvCell(`${report.period.startDate} to ${report.period.endDate}`),
    ].join(","),
    [csvCell("Compared with"), csvCell(report.period.previous.label)].join(","),
    [csvCell("Scope"), csvCell(report.scope.label)].join(","),
    [csvCell("Timezone"), csvCell(report.timeZone)].join(","),
    [csvCell("Generated"), csvCell(report.generatedAt)].join(","),
    [
      csvCell("Note"),
      csvCell(
        report.expenses.transactions > 0 || report.product !== null
          ? "Cost of goods and operating expenses below are this gym's own recorded figures."
          : "Recorded revenue only. No expenses recorded, so these figures are not profit.",
      ),
    ].join(","),
  ];

  lines.push(
    ...section(
      "Summary",
      ["Metric", "This period", "Previous period", "Change"],
      [
        // Gross, refunds and net as three separate lines. A CSV is what gets
        // reconciled against a bank statement, so the two components have to
        // be visible rather than folded into one figure.
        ["Collected (gross)", money(report.revenue.totalMinor), "", ""],
        ["Refunds issued in this period", money(report.revenue.refundedMinor), "", ""],
        [
          "Net revenue",
          money(report.revenue.netMinor),
          money(report.revenue.comparison.previousMinor),
          money(report.revenue.comparison.differenceMinor),
        ],
        [
          "Successful payments",
          report.revenue.transactions,
          report.revenue.transactionsComparison.previous,
          report.revenue.transactionsComparison.difference,
        ],
        [
          "Average per payment",
          money(report.revenue.averageMinor),
          money(report.revenue.averageComparison.previousMinor),
          money(report.revenue.averageComparison.differenceMinor),
        ],
        [
          "Awaiting confirmation",
          money(report.outstanding.pendingMinor),
          "",
          `${report.outstanding.pendingCount} payment(s)`,
        ],
        ...(report.product
          ? [
              [
                "Product sales collected (after discount, GST included)",
                money(report.product.collectedMinor),
                "",
                "",
              ],
              [
                "Total collected incl. product sales (net of refunds)",
                money(report.combined.totalMinor),
                money(report.combined.comparison.previousMinor),
                money(report.combined.comparison.differenceMinor),
              ],
            ]
          : []),
      ],
    ),
  );

  if (report.receivables) {
    lines.push(
      ...section(
        "Memberships sold vs collected (memberships that started in this period)",
        ["Metric", "Value"],
        [
          ["Memberships started", report.receivables.termsSold],
          ["Sold for", money(report.receivables.soldMinor)],
          ["Collected so far (includes money received after this period)", money(report.receivables.collectedMinor)],
          ["Balance due", money(report.receivables.balanceDueMinor)],
          ["Memberships with a balance due", report.receivables.termsWithBalance],
        ],
      ),
    );
  }

  if (report.membership) {
    lines.push(
      ...section(
        "Membership revenue",
        ["Metric", "Value"],
        [
          ["Membership revenue", money(report.membership.revenueMinor)],
          ["Membership payments", report.membership.transactions],
          ["Average membership payment", money(report.membership.averageMinor)],
          ["Revenue from new members", money(report.membership.newRevenueMinor)],
          ["Revenue from renewals", money(report.membership.renewalRevenueMinor)],
          ["Memberships started (new members)", report.membership.startedNew],
          ["Memberships started (renewals)", report.membership.startedRenewal],
        ],
      ),
    );
  }

  if (report.product) {
    lines.push(
      ...section(
        "Product sales",
        ["Metric", "Value"],
        [
          ["Product revenue (net of GST)", money(report.product.revenueMinor)],
          ["Cost of goods sold", money(report.product.cogsMinor)],
          ["Gross profit", money(report.product.grossProfitMinor)],
          ["Units sold", report.product.unitsSold],
          ["Sales", report.product.transactions],
          ["Average sale", money(report.product.averageMinor)],
          ["Collected from sales (after discount, GST included)", money(report.product.collectedMinor)],
          ["Discounts given", money(report.product.discountMinor)],
          ["GST on product sales", money(report.product.gstMinor)],
        ],
      ),
    );
    if (report.product.topProducts.length > 0) {
      lines.push(
        ...section(
          "Top products",
          ["Product", "Units", "Revenue (net of GST)", "Gross profit"],
          report.product.topProducts.map((p) => [p.name, p.units, money(p.revenueMinor), money(p.profitMinor)]),
        ),
      );
    }
  }

  if (report.expenses.transactions > 0) {
    lines.push(
      ...section(
        "Expenses",
        ["Metric", "Value"],
        [
          ["Total recorded expenses", money(report.expenses.totalMinor)],
          ["Operating expenses (excludes \"Inventory Purchase\" category)", money(report.expenses.operatingMinor)],
          ["Entries", report.expenses.transactions],
          ["Generated from recurring expenses", `${money(report.expenses.recurringMinor)} (${report.expenses.recurringCount} entries)`],
          ["GST paid on expenses (excludes Inventory Purchase)", money(report.expenses.gstPaidMinor)],
        ],
      ),
    );
    lines.push(
      ...section(
        "Expenses by category",
        ["Category", "Amount", "Share", "Entries"],
        report.expenses.byCategory.map((c) => [c.label, money(c.amountMinor), formatShare(c.share), c.count]),
      ),
    );
  }

  if (report.expenses.transactions > 0 || report.product) {
    lines.push(
      ...section(
        "Profitability",
        ["Metric", "This period", "Previous period"],
        [
          ["Gross profit", money(report.profitability.grossProfitMinor), ""],
          ["Operating expenses", money(report.profitability.operatingExpensesMinor), ""],
          [
            "Net profit",
            money(report.profitability.netProfitMinor),
            money(report.profitability.netComparison.previousMinor),
          ],
        ],
      ),
    );
  }

  if (report.gst.collectedMinor > 0 || report.gst.paidMinor > 0) {
    lines.push(
      ...section(
        "GST",
        ["Metric", "Value"],
        [
          ["GST collected on memberships", money(report.gst.collectedOnMembershipsMinor)],
          ["GST collected on products", money(report.gst.collectedOnProductsMinor)],
          ["Total GST collected", money(report.gst.collectedMinor)],
          ["GST paid on inventory purchases", money(report.gst.paidOnPurchasesMinor)],
          ["GST paid on expenses", money(report.gst.paidOnExpensesMinor)],
          ["Total GST paid", money(report.gst.paidMinor)],
          ["Net GST (collected less paid)", money(report.gst.netMinor)],
        ],
      ),
    );
  }

  if (report.inventory) {
    lines.push(
      ...section(
        "Inventory snapshot (current, not scoped to this period)",
        ["Metric", "Value"],
        [
          ["Products", report.inventory.totalProducts],
          ["Total quantity", report.inventory.totalQuantity],
          ["Inventory value", money(report.inventory.valueMinor)],
          ["Low on stock", report.inventory.lowStockCount],
          ["Expiring within 30 days", report.inventory.expiringCount],
        ],
      ),
    );
  }

  if (report.platformCosts) {
    lines.push(
      ...section(
        "Paid to MyFitDesk (whole gym, not deducted from profit)",
        ["Item", "Amount"],
        [
          ["Subscription", money(report.platformCosts.subscriptionMinor)],
          ["WhatsApp credits", money(report.platformCosts.whatsappCreditsMinor)],
          ["Total", money(report.platformCosts.totalMinor)],
        ],
      ),
    );
  }

  lines.push(
    ...section(
      `Revenue by ${report.period.granularity}`,
      [
        "Period",
        "Revenue",
        "Payments",
        "Membership revenue",
        "Other revenue",
        "Product sales",
        "Expenses (net of GST)",
        "Previous period revenue",
      ],
      report.trend.map((point) => [
        point.fullLabel,
        money(point.revenueMinor),
        point.transactions,
        money(point.membershipMinor),
        money(point.otherMinor),
        money(point.productMinor),
        money(point.expensesMinor),
        point.previousRevenueMinor === null ? "" : money(point.previousRevenueMinor),
      ]),
    ),
  );

  lines.push(
    ...section(
      "Revenue by source (product sales are GST-inclusive, from Inventory)",
      ["Source", "Revenue", "Share", "Payments / sales"],
      report.sources.map((s) => [s.label, money(s.amountMinor), formatShare(s.share), s.count]),
    ),
  );

  if (report.plans.length > 0) {
    lines.push(
      ...section(
        "Revenue by plan",
        ["Plan", "Revenue", "Share of membership revenue", "Payments"],
        report.plans.map((p) => [p.label, money(p.amountMinor), formatShare(p.share), p.count]),
      ),
    );
  }

  if (report.groups.length > 0) {
    lines.push(
      ...section(
        "Membership revenue by group",
        ["Group", "Revenue", "Share of membership revenue", "Payments"],
        report.groups.map((g) => [g.label, money(g.amountMinor), formatShare(g.share), g.count]),
      ),
    );
  }

  if (report.collectors.length > 0) {
    lines.push(
      ...section(
        "Collected by",
        ["Recorded by", "Collected", "Share", "Payments"],
        report.collectors.map((c) => [c.label, money(c.amountMinor), formatShare(c.share), c.count]),
      ),
    );
  }

  lines.push(
    ...section(
      "Revenue by payment method (payments and product sales)",
      ["Method", "Revenue", "Share", "Payments / sales"],
      report.methods.map((m) => [m.label, money(m.amountMinor), formatShare(m.share), m.count]),
    ),
  );

  lines.push(
    ...section(
      "Transactions by status",
      ["Status", "Payments", "Value", "Counts as revenue"],
      report.statuses.map((s) => [
        s.label,
        s.count,
        money(s.amountMinor),
        s.countsAsRevenue ? "Yes" : "No",
      ]),
    ),
  );

  if (report.branches.length > 1) {
    lines.push(
      ...section(
        "Revenue by branch",
        ["Branch", "Revenue", "Share", "Payments"],
        report.branches.map((b) => [b.label, money(b.amountMinor), formatShare(b.share), b.count]),
      ),
    );
  }

  if (report.insights.length > 0) {
    lines.push(...section("Insights", ["Observation"], report.insights.map((i) => [i.text])));
  }

  const slug = report.gymName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  const filename = `${slug || "gym"}-financial-report-${report.period.startDate}-to-${report.period.endDate}.csv`;

  // A BOM so Excel opens the ₹ symbol as UTF-8 rather than mojibake.
  return new Response(`﻿${lines.join("\n")}\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = withApiMonitoring(async (request: NextRequest) => {
  const response = await handleGET(request);
  if (!response.ok) return response;
  const ctx = await getSessionContext();
  await recordGymDownload(ctx.organization.id, "reports");
  return response;
});
