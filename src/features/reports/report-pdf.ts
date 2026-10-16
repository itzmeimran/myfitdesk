import { CATEGORICAL, CHART_GRID, CHART_REFERENCE, STATUS_COLOR } from "./chart-theme";
import { axisLabelIndices } from "./axis";
import { formatCompactMinor, formatMoneyCode, formatPercentChange, formatShare } from "./format";
import type { FinancialReport } from "./types";

/**
 * The downloadable PDF — a business report, not a data dump.
 *
 * Built with jsPDF's own vector primitives rather than by rasterising the
 * page. Two reasons: a screenshot of a dashboard is unreadable at print
 * size and carries the app's chrome into a document meant to be shared, and
 * a vector chart stays crisp at any zoom without shipping a megabyte of
 * PNG. It costs a second implementation of the chart geometry, which is
 * why both implementations read the *same* `FinancialReport` — the numbers
 * cannot disagree, only the drawing does.
 *
 * jsPDF is imported dynamically at call time so its ~350KB never lands in
 * the initial bundle for a page most visits will only read on screen.
 *
 * Nothing here prints a database identifier: the report object it consumes
 * carries names, labels and amounts only.
 */

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 42;
const CONTENT = PAGE.width - MARGIN * 2;

const INK: RGB = [27, 21, 18];
const MUTE: RGB = [111, 98, 89];
const PAPER: RGB = [247, 242, 234];
const SAND: RGB = [237, 228, 214];

type RGB = [number, number, number];

function hex(value: string): RGB {
  const n = parseInt(value.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

type Doc = import("jspdf").jsPDF;

type Cursor = { y: number; page: number };

export async function downloadReportPdf(
  report: FinancialReport,
  logoDataUrl: string | null,
): Promise<void> {
  const doc = await createReportPdf(report, logoDataUrl);
  doc.save(fileNameFor(report));
}

/** The same PDF as the browser download, returned for authenticated mobile downloads. */
export async function reportPdfBytes(report: FinancialReport): Promise<ArrayBuffer> {
  const doc = await createReportPdf(report, null);
  return doc.output("arraybuffer");
}

async function createReportPdf(report: FinancialReport, logoDataUrl: string | null): Promise<Doc> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });

  const cursor: Cursor = { y: 0, page: 1 };

  drawCoverBand(doc, report, logoDataUrl);
  cursor.y = 168;

  cursor.y = drawSummary(doc, report, cursor.y);
  cursor.y = drawProfitability(doc, report, cursor.y, cursor);
  cursor.y = drawTrend(doc, report, cursor.y, cursor);
  cursor.y = drawBreakdowns(doc, report, cursor.y, cursor);
  cursor.y = drawTables(doc, report, cursor.y, cursor);
  cursor.y = drawInsights(doc, report, cursor.y, cursor);
  drawScopeNote(doc, report, cursor);

  stampFooters(doc, report);

  return doc;
}

export function fileNameFor(report: FinancialReport): string {
  const slug = report.gymName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  return `${slug || "gym"}-financial-report-${report.period.startDate}-to-${report.period.endDate}.pdf`;
}

function drawCoverBand(doc: Doc, report: FinancialReport, logoDataUrl: string | null) {
  doc.setFillColor(...INK);
  doc.rect(0, 0, PAGE.width, 132, "F");

  let textLeft = MARGIN;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", MARGIN, 30, 42, 42, undefined, "FAST");
      textLeft = MARGIN + 54;
    } catch {
      // A logo that will not decode must never cost the owner their report.
      textLeft = MARGIN;
    }
  }

  doc.setTextColor(242, 193, 78);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("FINANCIAL REPORT", textLeft, 44, { charSpace: 1.4 });

  doc.setTextColor(...PAPER);
  doc.setFontSize(21);
  doc.text(truncate(doc, report.gymName, CONTENT - (textLeft - MARGIN) - 10, 21), textLeft, 68);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(179, 169, 157);
  doc.text(
    `${report.period.label}  ·  ${formatDate(report.period.startDate)} – ${formatDate(
      report.period.endDate,
    )}`,
    textLeft,
    88,
  );
  doc.text(
    `${report.scope.label}  ·  Generated ${formatDateTime(report.generatedAt, report.timeZone)}`,
    textLeft,
    104,
  );

  // The one sentence this document must never be read without. Only a gym
  // actually using Expenses/Inventory (migration 0058) has a real profit
  // figure behind it — see hasCostData's own reasoning in insights.ts.
  const hasCostData = report.expenses.transactions > 0 || report.product !== null || (report.profitability.inventoryLossMinor ?? 0) > 0;
  doc.setFillColor(...SAND);
  doc.rect(0, 132, PAGE.width, 22, "F");
  doc.setTextColor(...MUTE);
  doc.setFontSize(8.5);
  doc.text(
    hasCostData
      ? "Revenue recorded by MyFitDesk. Cost of goods and operating expenses are this gym's own recorded figures."
      : "Revenue recorded by MyFitDesk. No expenses recorded this period, so these figures are not profit.",
    MARGIN,
    146,
  );
}

function sectionTitle(doc: Doc, title: string, y: number): number {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...INK);
  doc.text(title, MARGIN, y);
  doc.setDrawColor(...hex(CHART_GRID));
  doc.setLineWidth(0.8);
  doc.line(MARGIN, y + 5, MARGIN + CONTENT, y + 5);
  return y + 20;
}

function drawSummary(doc: Doc, report: FinancialReport, startY: number): number {
  let y = sectionTitle(doc, "Financial overview", startY);

  const cards: { label: string; value: string; note: string }[] = [
    {
      // Net of refunds — see the matching note on the Reports page. A PDF is
      // the copy most likely to be filed or handed to an accountant, so it
      // must not report gross under a "revenue" heading.
      label: report.revenue.refundedMinor > 0 ? "NET REVENUE" : "TOTAL REVENUE",
      value: formatMoneyCode(report.revenue.netMinor, report.currency),
      note:
        report.revenue.refundedMinor > 0
          ? `${formatMoneyCode(report.revenue.totalMinor, report.currency)} less ${formatMoneyCode(
              report.revenue.refundedMinor,
              report.currency,
            )} refunded`
          : changeNote(report.revenue.comparison.percentChange, report.period.previous.label),
    },
    {
      label: "SUCCESSFUL PAYMENTS",
      value: String(report.revenue.transactions),
      note: changeNote(
        report.revenue.transactionsComparison.percentChange,
        report.period.previous.label,
      ),
    },
    {
      label: "AVERAGE PER PAYMENT",
      value: formatMoneyCode(report.revenue.averageMinor, report.currency),
      note: changeNote(report.revenue.averageComparison.percentChange, report.period.previous.label),
    },
  ];

  const cardWidth = (CONTENT - 16) / 3;
  cards.forEach((card, index) => {
    const x = MARGIN + index * (cardWidth + 8);
    doc.setDrawColor(...hex(CHART_GRID));
    doc.setLineWidth(1);
    doc.rect(x, y, cardWidth, 62);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...MUTE);
    doc.text(card.label, x + 10, y + 16, { charSpace: 0.8 });
    doc.setFontSize(15);
    doc.setTextColor(...INK);
    doc.text(truncate(doc, card.value, cardWidth - 20, 15), x + 10, y + 37);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTE);
    doc.text(truncate(doc, card.note, cardWidth - 20, 7.5), x + 10, y + 52);
  });

  y += 76;

  const lines: string[] = [];
  if (report.membership) {
    lines.push(
      `Membership revenue: ${formatMoneyCode(report.membership.revenueMinor, report.currency)} across ${
        report.membership.transactions
      } payment${report.membership.transactions === 1 ? "" : "s"} · new ${formatMoneyCode(
        report.membership.newRevenueMinor,
        report.currency,
      )} · renewals ${formatMoneyCode(report.membership.renewalRevenueMinor, report.currency)}`,
    );
    lines.push(
      `Memberships started in this period: ${report.membership.startedNew} new, ${report.membership.startedRenewal} renewed`,
    );
  }
  if (report.other.transactions > 0) {
    lines.push(
      `Payments not linked to a membership: ${formatMoneyCode(
        report.other.revenueMinor,
        report.currency,
      )} across ${report.other.transactions} payment${report.other.transactions === 1 ? "" : "s"}`,
    );
  }
  if (report.product) {
    lines.push(
      `Product sales collected: ${formatMoneyCode(report.product.collectedMinor, report.currency)} (after discount, GST included) · everything customers paid, memberships and products together: ${formatMoneyCode(
        report.combined.totalMinor,
        report.currency,
      )}`,
    );
  }
  if (report.receivables) {
    lines.push(
      `Memberships started in this period: ${report.receivables.termsSold} sold for ${formatMoneyCode(
        report.receivables.soldMinor,
        report.currency,
      )}, ${formatMoneyCode(report.receivables.collectedMinor, report.currency)} collected so far${
        report.receivables.balanceDueMinor > 0
          ? ` · balance due ${formatMoneyCode(report.receivables.balanceDueMinor, report.currency)} on ${
              report.receivables.termsWithBalance
            }`
          : ""
      }`,
    );
  }
  if (report.outstanding.pendingCount > 0) {
    lines.push(
      `Awaiting confirmation (not counted above): ${formatMoneyCode(
        report.outstanding.pendingMinor,
        report.currency,
      )} across ${report.outstanding.pendingCount} payment${
        report.outstanding.pendingCount === 1 ? "" : "s"
      }`,
    );
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  for (const line of lines) {
    doc.text(truncate(doc, line, CONTENT, 9), MARGIN, y);
    y += 14;
  }

  return y + 10;
}

/** Cost of goods, operating expenses, gross/net profit and the GST split —
 * drawn only when there is genuine data behind it (a gym using no
 * Inventory/Expenses feature at all sees no section here rather than a
 * profit figure that would just equal revenue). Mirrors the same
 * `hasCostData` gate insights.ts uses so the PDF and the on-screen insights
 * can't disagree about whether this gym "has" cost data. */
function drawProfitability(doc: Doc, report: FinancialReport, startY: number, cursor: Cursor): number {
  const hasCostData = report.expenses.transactions > 0 || report.product !== null || (report.profitability.inventoryLossMinor ?? 0) > 0;
  if (!hasCostData) return startY;

  let y = ensureSpace(doc, startY, 140, cursor);
  y = sectionTitle(doc, "Cost & profitability", y);

  const cards: { label: string; value: string; note?: string }[] = [
    { label: "COST OF GOODS SOLD", value: formatMoneyCode(report.product?.cogsMinor ?? 0, report.currency) },
    { label: "OPERATING EXPENSES", value: formatMoneyCode(report.profitability.operatingExpensesMinor, report.currency) },
    { label: "GROSS PROFIT", value: formatMoneyCode(report.profitability.grossProfitMinor, report.currency) },
    {
      label: "NET PROFIT",
      value: formatMoneyCode(report.profitability.netProfitMinor, report.currency),
      note: changeNote(report.profitability.netComparison.percentChange, report.period.previous.label),
    },
  ];

  const cardWidth = (CONTENT - 24) / 4;
  cards.forEach((card, index) => {
    const x = MARGIN + index * (cardWidth + 8);
    doc.setDrawColor(...hex(CHART_GRID));
    doc.setLineWidth(1);
    doc.rect(x, y, cardWidth, 50);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTE);
    doc.text(truncate(doc, card.label, cardWidth - 16, 6.5), x + 8, y + 14, { charSpace: 0.6 });
    doc.setFontSize(13);
    doc.setTextColor(...INK);
    doc.text(truncate(doc, card.value, cardWidth - 16, 13), x + 8, y + 34);
    if (card.note) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.5);
      doc.setTextColor(...MUTE);
      doc.text(truncate(doc, card.note, cardWidth - 16, 6.5), x + 8, y + 45);
    }
  });
  y += 64;

  const lines: string[] = [];
  if (report.product) {
    lines.push(
      `Product revenue: ${formatMoneyCode(report.product.revenueMinor, report.currency)} across ${
        report.product.unitsSold
      } unit${report.product.unitsSold === 1 ? "" : "s"} sold in ${report.product.transactions} sale${
        report.product.transactions === 1 ? "" : "s"
      }${
        report.product.discountMinor > 0
          ? ` · ${formatMoneyCode(report.product.discountMinor, report.currency)} discount given`
          : ""
      }`,
    );
  }
  if (report.expenses.transactions > 0) {
    lines.push(
      `Recorded expenses: ${formatMoneyCode(report.expenses.totalMinor, report.currency)} across ${
        report.expenses.transactions
      } entr${report.expenses.transactions === 1 ? "y" : "ies"}${
        report.expenses.inventoryPurchaseCategoryMinor > 0
          ? ` (${formatMoneyCode(report.expenses.inventoryPurchaseCategoryMinor, report.currency)} categorised "Inventory Purchase", excluded here to avoid double-counting cost of goods)`
          : ""
      }`,
    );
  }
  if (report.expenses.recurringCount > 0) {
    lines.push(
      `${formatMoneyCode(report.expenses.recurringMinor, report.currency)} of expenses (${
        report.expenses.recurringCount
      } entr${report.expenses.recurringCount === 1 ? "y" : "ies"}) were generated automatically from recurring expenses`,
    );
  }
  if (report.gst.collectedMinor > 0 || report.gst.paidMinor > 0) {
    lines.push(
      `GST collected: ${formatMoneyCode(report.gst.collectedMinor, report.currency)} · GST paid on purchases and expenses: ${formatMoneyCode(
        report.gst.paidMinor,
        report.currency,
      )} · net ${formatMoneyCode(report.gst.netMinor, report.currency)}`,
    );
  }
  if (report.profitability.inventoryLossMinor) lines.push(`Inventory losses and count corrections: ${formatMoneyCode(report.profitability.inventoryLossMinor, report.currency)}, deducted from net profit`);
  if (report.platformCosts) {
    lines.push(
      `Paid to MyFitDesk this period: ${formatMoneyCode(report.platformCosts.totalMinor, report.currency)} (subscription ${formatMoneyCode(
        report.platformCosts.subscriptionMinor,
        report.currency,
      )}, WhatsApp credits ${formatMoneyCode(
        report.platformCosts.whatsappCreditsMinor,
        report.currency,
      )}) — whole gym, not deducted from profit above`,
    );
  }
  if (report.inventory) {
    lines.push(
      `Inventory on hand: ${formatMoneyCode(report.inventory.valueMinor, report.currency)} across ${
        report.inventory.totalQuantity
      } unit${report.inventory.totalQuantity === 1 ? "" : "s"} (${report.inventory.totalProducts} product${
        report.inventory.totalProducts === 1 ? "" : "s"
      }, ${report.inventory.lowStockCount} low on stock) — a current snapshot, not scoped to this period`,
    );
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  for (const line of lines) {
    const wrapped = doc.splitTextToSize(pdfSafe(line), CONTENT) as string[];
    doc.text(wrapped, MARGIN, y);
    y += wrapped.length * 12;
  }

  if (report.expenses.byCategory.length > 0) {
    y = ensureSpace(doc, y + 8, 100, cursor);
    y = sectionTitle(doc, "Expenses by category", y);
    y = drawTable(
      doc,
      ["Category", "Entries", "Amount", "Share"],
      report.expenses.byCategory
        .slice(0, 8)
        .map((c) => [c.label, String(c.count), formatMoneyCode(c.amountMinor, report.currency), formatShare(c.share)]),
      y,
    );
  }

  if (report.product && report.product.topProducts.length > 0) {
    y = ensureSpace(doc, y + 8, 100, cursor);
    y = sectionTitle(doc, "Top products", y);
    y = drawTable(
      doc,
      ["Product", "Units", "Revenue", "Gross profit"],
      report.product.topProducts.map((p) => [
        p.name,
        String(p.units),
        formatMoneyCode(p.revenueMinor, report.currency),
        formatMoneyCode(p.profitMinor, report.currency),
      ]),
      y,
    );
  }

  return y + 6;
}

const CHART_HEIGHT = 150;

function drawTrend(doc: Doc, report: FinancialReport, startY: number, cursor: Cursor): number {
  let y = ensureSpace(doc, startY, CHART_HEIGHT + 60, cursor);
  y = sectionTitle(doc, `Revenue trend — ${report.period.label}`, y);

  const points = report.trend;
  if (points.length === 0 || points.every((p) => p.revenueMinor === 0)) {
    return note(doc, "No revenue was recorded in this period.", y);
  }

  const plotLeft = MARGIN + 52;
  const plotWidth = CONTENT - 52;
  const plotTop = y;
  const plotHeight = CHART_HEIGHT;
  const hasPrevious = points.some((p) => p.previousRevenueMinor !== null);
  const max = niceMax(
    Math.max(
      ...points.map((p) => p.revenueMinor),
      ...(hasPrevious ? points.map((p) => p.previousRevenueMinor ?? 0) : [0]),
    ),
  );

  const xFor = (i: number) =>
    plotLeft + (points.length <= 1 ? plotWidth / 2 : (plotWidth * i) / (points.length - 1));
  const yFor = (v: number) => plotTop + plotHeight - (max === 0 ? 0 : (plotHeight * v) / max);

  doc.setDrawColor(...hex(CHART_GRID));
  doc.setLineWidth(0.6);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  for (let i = 0; i <= 4; i++) {
    const value = (max * i) / 4;
    doc.line(plotLeft, yFor(value), plotLeft + plotWidth, yFor(value));
    doc.setTextColor(...MUTE);
    doc.text(formatCompactMinor(Math.round(value), report.currency, { currencyDisplay: "code" }), plotLeft - 6, yFor(value) + 2.5, {
      align: "right",
    });
  }

  if (hasPrevious) {
    doc.setDrawColor(...hex(CHART_REFERENCE));
    doc.setLineWidth(1);
    doc.setLineDashPattern([3, 3], 0);
    drawPolyline(doc, points.map((p, i) => [xFor(i), yFor(p.previousRevenueMinor ?? 0)] as const));
    doc.setLineDashPattern([], 0);
  }

  doc.setDrawColor(...hex(CATEGORICAL[0]));
  doc.setLineWidth(1.6);
  drawPolyline(doc, points.map((p, i) => [xFor(i), yFor(p.revenueMinor)] as const));

  // X labels — thinned to what fits, same rule the on-screen chart uses.
  const every = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor(plotWidth / 52))));
  const labelIndices = axisLabelIndices(points.length, every);
  doc.setFontSize(6.5);
  doc.setTextColor(...MUTE);
  points.forEach((p, i) => {
    if (!labelIndices.has(i)) return;
    doc.text(p.label, xFor(i), plotTop + plotHeight + 12, {
      align: i === 0 ? "left" : i === points.length - 1 ? "right" : "center",
    });
  });

  y = plotTop + plotHeight + 24;

  doc.setFontSize(7.5);
  doc.setTextColor(...MUTE);
  const legend = hasPrevious
    ? `Solid line: ${report.period.label}    Dashed line: ${report.period.previous.label}`
    : `Solid line: ${report.period.label}`;
  doc.text(legend, MARGIN, y);

  return y + 18;
}

function drawBreakdowns(doc: Doc, report: FinancialReport, startY: number, cursor: Cursor): number {
  let y = ensureSpace(doc, startY, 140, cursor);
  y = sectionTitle(doc, "Where the revenue came from", y);

  y = drawBarGroup(doc, report, y, report.sources, "No revenue to break down in this period.");

  if (report.membership && report.membership.newTransactions + report.membership.renewalTransactions > 0) {
    y = ensureSpace(doc, y + 6, 90, cursor);
    y = sectionTitle(doc, "New members vs renewals", y);
    const total = report.membership.newRevenueMinor + report.membership.renewalRevenueMinor;
    y = drawBarGroup(
      doc,
      report,
      y,
      [
        {
          key: "new",
          label: `New members (${report.membership.newTransactions})`,
          amountMinor: report.membership.newRevenueMinor,
          share: total === 0 ? 0 : report.membership.newRevenueMinor / total,
        },
        {
          key: "renewal",
          label: `Renewals (${report.membership.renewalTransactions})`,
          amountMinor: report.membership.renewalRevenueMinor,
          share: total === 0 ? 0 : report.membership.renewalRevenueMinor / total,
        },
      ],
      "No membership payments in this period.",
    );
  }

  if (report.groups.length > 1) {
    y = ensureSpace(doc, y + 6, 90, cursor);
    y = sectionTitle(doc, "Membership revenue by group", y);
    y = drawBarGroup(
      doc,
      report,
      y,
      report.groups.slice(0, 8),
      "No membership payments in this period.",
    );
  }

  return y;
}

function drawBarGroup(
  doc: Doc,
  report: FinancialReport,
  startY: number,
  slices: { key: string; label: string; amountMinor: number; share: number }[],
  emptyMessage: string,
): number {
  const drawable = slices.filter((s) => s.amountMinor > 0);
  if (drawable.length === 0) return note(doc, emptyMessage, startY);

  let y = startY;
  const labelWidth = 150;
  const barWidth = CONTENT - labelWidth - 96;
  const max = Math.max(...drawable.map((s) => s.amountMinor));

  drawable.forEach((slice, index) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(truncate(doc, slice.label, labelWidth - 8, 8.5), MARGIN, y + 8);

    const width = max === 0 ? 0 : (barWidth * slice.amountMinor) / max;
    doc.setFillColor(...hex(CATEGORICAL[index] ?? CHART_REFERENCE));
    doc.roundedRect(MARGIN + labelWidth, y, Math.max(width, 1.5), 10, 2, 2, "F");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(
      `${formatMoneyCode(slice.amountMinor, report.currency)}  ${formatShare(slice.share)}`,
      MARGIN + CONTENT,
      y + 8,
      { align: "right" },
    );
    y += 20;
  });

  return y + 6;
}

function drawTables(doc: Doc, report: FinancialReport, startY: number, cursor: Cursor): number {
  let y = startY;

  if (report.plans.length > 0) {
    y = ensureSpace(doc, y, 100, cursor);
    y = sectionTitle(doc, "Top plans by revenue", y);
    y = drawTable(
      doc,
      ["Plan", "Payments", "Revenue", "Share"],
      report.plans
        .slice(0, 8)
        .map((p) => [
          p.label,
          String(p.count),
          formatMoneyCode(p.amountMinor, report.currency),
          formatShare(p.share),
        ]),
      y,
    );
  }

  if (report.methods.length > 0) {
    y = ensureSpace(doc, y, 100, cursor);
    y = sectionTitle(doc, "Payment methods", y);
    y = drawTable(
      doc,
      ["Method", "Payments", "Revenue", "Share"],
      report.methods.map((m) => [
        m.label,
        String(m.count),
        formatMoneyCode(m.amountMinor, report.currency),
        formatShare(m.share),
      ]),
      y,
    );
  }

  if (report.statuses.length > 0) {
    y = ensureSpace(doc, y, 100, cursor);
    y = sectionTitle(doc, "Transactions by status", y);
    y = drawTable(
      doc,
      ["Status", "Payments", "Value", "Counts as revenue"],
      report.statuses.map((s) => [
        s.label,
        String(s.count),
        formatMoneyCode(s.amountMinor, report.currency),
        s.countsAsRevenue ? "Yes" : "No",
      ]),
      y,
      report.statuses.map((s) => STATUS_COLOR[s.key] ?? CHART_REFERENCE),
    );
  }

  if (report.collectors.length > 1) {
    y = ensureSpace(doc, y, 100, cursor);
    y = sectionTitle(doc, "Collected by", y);
    y = drawTable(
      doc,
      ["Recorded by", "Payments", "Collected", "Share"],
      report.collectors.slice(0, 10).map((c) => [
        c.label,
        String(c.count),
        formatMoneyCode(c.amountMinor, report.currency),
        formatShare(c.share),
      ]),
      y,
    );
  }

  if (report.branches.length > 1) {
    y = ensureSpace(doc, y, 100, cursor);
    y = sectionTitle(doc, "Revenue by branch", y);
    y = drawTable(
      doc,
      ["Branch", "Payments", "Revenue", "Share"],
      report.branches.map((b) => [
        b.label,
        String(b.count),
        formatMoneyCode(b.amountMinor, report.currency),
        formatShare(b.share),
      ]),
      y,
    );
  }

  return y;
}

function drawTable(
  doc: Doc,
  head: string[],
  rows: string[][],
  startY: number,
  rowSwatches?: string[],
): number {
  let y = startY;
  const columns = [CONTENT * 0.4, CONTENT * 0.16, CONTENT * 0.24, CONTENT * 0.2];
  const xFor = (index: number) =>
    MARGIN + columns.slice(0, index).reduce((sum, w) => sum + w, 0);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...MUTE);
  head.forEach((heading, index) => {
    doc.text(heading.toUpperCase(), index === 0 ? xFor(0) : xFor(index) + columns[index], y, {
      align: index === 0 ? "left" : "right",
      charSpace: 0.6,
    });
  });
  y += 6;
  doc.setDrawColor(...hex(CHART_GRID));
  doc.setLineWidth(0.6);
  doc.line(MARGIN, y, MARGIN + CONTENT, y);
  y += 12;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  rows.forEach((row, rowIndex) => {
    row.forEach((cell, index) => {
      doc.setTextColor(...INK);
      if (index === 0) {
        let x = xFor(0);
        if (rowSwatches?.[rowIndex]) {
          doc.setFillColor(...hex(rowSwatches[rowIndex]));
          doc.rect(x, y - 6, 6, 6, "F");
          x += 11;
        }
        doc.text(truncate(doc, cell, columns[0] - (x - xFor(0)) - 6, 8.5), x, y);
      } else {
        doc.text(cell, xFor(index) + columns[index], y, { align: "right" });
      }
    });
    y += 15;
    doc.setDrawColor(240, 234, 224);
    doc.line(MARGIN, y - 10, MARGIN + CONTENT, y - 10);
  });

  return y + 8;
}

function drawInsights(doc: Doc, report: FinancialReport, startY: number, cursor: Cursor): number {
  if (report.insights.length === 0) return startY;
  let y = ensureSpace(doc, startY, 40 + report.insights.length * 26, cursor);
  y = sectionTitle(doc, "Insights", y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  for (const insight of report.insights) {
    doc.setFillColor(...hex(CATEGORICAL[0]));
    doc.circle(MARGIN + 2.5, y - 3, 2, "F");
    doc.setTextColor(...INK);
    const lines = doc.splitTextToSize(pdfSafe(insight.text), CONTENT - 16) as string[];
    doc.text(lines, MARGIN + 12, y);
    y += lines.length * 12 + 6;
  }

  return y + 6;
}

function drawScopeNote(doc: Doc, report: FinancialReport, cursor: Cursor) {
  const y = ensureSpace(doc, cursor.y, 70, cursor);
  doc.setDrawColor(...hex(CHART_GRID));
  doc.setLineWidth(0.8);
  doc.line(MARGIN, y, MARGIN + CONTENT, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTE);
  const hasCostData = report.expenses.transactions > 0 || report.product !== null || (report.profitability.inventoryLossMinor ?? 0) > 0;
  const notes = [
    `Scope: ${report.scope.label}. Dates and daily boundaries are evaluated in ${report.timeZone}.`,
    "Revenue counts payments recorded as succeeded. Payments awaiting confirmation, rejected payments and refunds are reported separately and are not included in revenue totals. Product sales come from Inventory and expenses from Expenses; membership revenue includes any GST charged on it.",
    hasCostData
      ? "Gross and net profit are computed from this gym's own recorded product cost of goods and operating expenses — not an estimate. A category not recorded here is not included."
      : "No product sales or expenses were recorded for this gym in the periods shown, so this report covers recorded revenue only — not profit, margin or cash flow.",
  ];
  let noteY = y + 14;
  for (const line of notes) {
    const lines = doc.splitTextToSize(line, CONTENT) as string[];
    doc.text(lines, MARGIN, noteY);
    noteY += lines.length * 10 + 2;
  }
}

function stampFooters(doc: Doc, report: FinancialReport) {
  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...MUTE);
    doc.text(
      `${report.gymName} · ${report.period.label} · ${report.scope.label}`,
      MARGIN,
      PAGE.height - 24,
    );
    doc.text(`Page ${page} of ${total}`, MARGIN + CONTENT, PAGE.height - 24, { align: "right" });
  }
}

/** Starts a new page when the next block will not fit, and returns the y to
 * draw at. Every section calls this rather than assuming it fits. */
function ensureSpace(doc: Doc, y: number, needed: number, cursor: Cursor): number {
  if (y + needed <= PAGE.height - 60) return y;
  doc.addPage();
  cursor.page += 1;
  return MARGIN;
}

function note(doc: Doc, text: string, y: number): number {
  doc.setFont("helvetica", "italic");
  doc.setFontSize(9);
  doc.setTextColor(...MUTE);
  doc.text(text, MARGIN, y);
  doc.setFont("helvetica", "normal");
  return y + 20;
}

function drawPolyline(doc: Doc, points: readonly (readonly [number, number])[]) {
  if (points.length === 0) return;
  if (points.length === 1) {
    doc.line(points[0][0] - 6, points[0][1], points[0][0] + 6, points[0][1]);
    return;
  }
  for (let i = 1; i < points.length; i++) {
    doc.line(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

function changeNote(percent: number | null, previousLabel: string): string {
  const formatted = formatPercentChange(percent);
  return formatted ? `${formatted} vs ${previousLabel}` : `No comparable figure for ${previousLabel}`;
}

/**
 * Rewrites characters jsPDF's built-in WinAnsi fonts cannot draw.
 *
 * Only ₹ matters in practice — it has no WinAnsi codepoint and prints as a
 * stray superscript. Amounts the PDF formats itself already use the ISO
 * code (`formatMoneyCode`), but insight sentences are composed on the
 * server with the on-screen symbol, so they pass through here. Applied
 * inside `truncate` as well, which every free-text string in the document
 * goes through.
 */
function pdfSafe(text: string): string {
  return text.replace(/\u20b9\s?/g, "INR ");
}

function truncate(doc: Doc, raw: string, maxWidth: number, fontSize: number): string {
  const text = pdfSafe(raw);
  doc.setFontSize(fontSize);
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let candidate = text;
  while (candidate.length > 1 && doc.getTextWidth(`${candidate}…`) > maxWidth) {
    candidate = candidate.slice(0, -1);
  }
  return `${candidate}…`;
}

function formatDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatDateTime(instant: string, timeZone: string): string {
  return new Date(instant).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}
