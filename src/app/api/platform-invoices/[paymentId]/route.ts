import { withApiMonitoring } from "@/core/perf/api-monitor";
import { jsPDF } from "jspdf";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { realName } from "@/core/text/display-name";
import { describeInstrument } from "@/features/payment-gateway/instrument";

/**
 * The subscription invoice — a gym owner's proof of what they paid
 * MyFitDesk for their own SaaS package. Rebuilt from a near-blank
 * minimum (wordmark, "Billed to" name only, one line item, a flat "Total
 * paid", one footer line) into a document that actually answers who was
 * billed, what was purchased, how it was paid and how to get support —
 * every value pulled from data that already exists (platform_payments,
 * organizations, staff_memberships), never invented. Two fields are
 * deliberately absent and always will be until they exist for real:
 * MyFitDesk's own GSTIN and office address (this business has neither —
 * see CLAUDE.md's "Decisions already made") and any GST charged on this
 * purchase (platform billing has no tax logic at all; `organizations.
 * gst_enabled` governs what a GYM charges its OWN members, not what
 * MyFitDesk charges the gym).
 */

function dateLabel(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(date);
}

// jsPDF's built-in Helvetica is WinAnsi-encoded and has no glyph for ₹
// (U+20B9) — the same gotcha src/features/reports/report-pdf.ts already
// documents and works around. "INR 2,499.00", never the rupee sign.
function amountLabel(minor: number, currency: string): string {
  return `${currency} ${new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100)}`;
}

function capitalize(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

async function handleGET(
  _request: Request,
  { params }: { params: Promise<{ paymentId: string }> },
) {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return new Response("Not found", { status: 404 });

  const { paymentId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_payments")
    .select(
      "id, amount_minor, currency, status, invoice_number, paid_at, period_start, period_end, provider_payment_id, provider_metadata, initiated_by, platform_packages(name, billing_period)",
    )
    .eq("id", paymentId)
    .eq("organization_id", ctx.organization.id)
    .eq("status", "succeeded")
    .maybeSingle();

  if (error || !data?.invoice_number) return new Response("Invoice not found", { status: 404 });

  const row = data as typeof data & { platform_packages: { name: string; billing_period: string } | null };
  const invoiceNumber = data.invoice_number;
  const timeZone = ctx.organization.default_timezone;

  // Who to bill — the owner who actually paid, when we can name them,
  // otherwise omitted rather than guessed (the same rule the payment
  // receipt email already follows: an email-derived fallback like
  // "Ikik790" has no place on a document a customer reads).
  let owner: { email: string | null; firstName: string | null; lastName: string | null; phone: string | null } | null = null;
  if (row.initiated_by) {
    const { data: staffRow } = await supabase
      .from("staff_memberships")
      .select("email, first_name, last_name, phone_e164")
      .eq("organization_id", ctx.organization.id)
      .eq("user_id", row.initiated_by)
      .maybeSingle();
    if (staffRow) {
      owner = { email: staffRow.email, firstName: staffRow.first_name, lastName: staffRow.last_name, phone: staffRow.phone_e164 };
    }
  }

  const org = ctx.organization;
  const addressParts = [
    org.address_line,
    [org.city, org.state].filter(Boolean).join(", "),
    [org.postal_code, org.country].filter(Boolean).join(" "),
  ].filter((part): part is string => Boolean(part && part.trim().length > 0));

  const ownerName = owner ? realName({ firstName: owner.firstName, lastName: owner.lastName }) : null;
  const instrument = describeInstrument(row.provider_metadata as Record<string, unknown> | null);
  const packageName = row.platform_packages?.name ?? "MyFitDesk subscription";
  const billingPeriodLabel = capitalize(row.platform_packages?.billing_period) ?? "—";
  const servicePeriod = `${dateLabel(row.period_start, timeZone)} – ${dateLabel(row.period_end, timeZone)}`;

  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const pageWidth = 595.28;
  const marginX = 42;
  const contentRight = pageWidth - marginX;

  const paper: [number, number, number] = [247, 242, 234];
  const ink: [number, number, number] = [27, 21, 18];
  const mute: [number, number, number] = [111, 98, 89];
  const gold: [number, number, number] = [242, 193, 78];
  const line: [number, number, number] = [228, 218, 203];
  const sand: [number, number, number] = [237, 228, 214];

  doc.setFillColor(...paper);
  doc.rect(0, 0, pageWidth, 841.89, "F");

  // ── Header band ──────────────────────────────────────────────────────
  const headerHeight = 148;
  doc.setFillColor(...ink);
  doc.rect(0, 0, pageWidth, headerHeight, "F");
  doc.setTextColor(...gold);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("MYFITDESK", marginX, 42, { charSpace: 1.5 });
  doc.setTextColor(...paper);
  doc.setFontSize(21);
  doc.text("Subscription Invoice", marginX, 72);

  const metaY1 = 104;
  const metaY2 = 121;
  const metaCols = [
    { x: marginX, label: "INVOICE", value: invoiceNumber },
    { x: marginX + 190, label: "STATUS", value: "PAID" },
    { x: marginX + 340, label: "INVOICE DATE", value: dateLabel(row.paid_at, timeZone) },
  ];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  for (const col of metaCols) {
    doc.setTextColor(...gold);
    doc.text(col.label, col.x, metaY1, { charSpace: 0.6 });
    doc.setTextColor(...paper);
    doc.setFontSize(11);
    doc.text(col.value, col.x, metaY2);
    doc.setFontSize(8.5);
  }

  // ── Billed to / Payment details ─────────────────────────────────────
  let y = headerHeight + 40;
  const rightColX = marginX + 300;
  const colWidth = 250;

  doc.setTextColor(...mute);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("BILLED TO", marginX, y, { charSpace: 0.6 });
  doc.text("PAYMENT DETAILS", rightColX, y, { charSpace: 0.6 });
  y += 18;

  let leftY = y;
  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  const gymNameLines = doc.splitTextToSize(org.name, colWidth);
  doc.text(gymNameLines, marginX, leftY);
  leftY += gymNameLines.length * 15 + 2;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...mute);
  for (const part of addressParts) {
    const wrapped = doc.splitTextToSize(part, colWidth);
    doc.text(wrapped, marginX, leftY);
    leftY += wrapped.length * 12.5;
  }
  if (org.contact_phone) {
    doc.text(org.contact_phone, marginX, leftY);
    leftY += 12.5;
  }
  if (org.contact_email) {
    doc.text(org.contact_email, marginX, leftY);
    leftY += 12.5;
  }

  if (ownerName) {
    leftY += 6;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(...mute);
    doc.text("ACCOUNT HOLDER", marginX, leftY, { charSpace: 0.5 });
    leftY += 13;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(...ink);
    doc.text(ownerName, marginX, leftY);
    leftY += 12.5;
    doc.setTextColor(...mute);
    if (owner?.email) {
      doc.text(owner.email, marginX, leftY);
      leftY += 12.5;
    }
    if (owner?.phone) {
      doc.text(owner.phone, marginX, leftY);
      leftY += 12.5;
    }
  }

  // Payment details column
  let rightY = y;
  const paymentRows: Array<[string, string]> = [["Payment date", dateLabel(row.paid_at, timeZone)]];
  if (instrument) paymentRows.push(["Payment method", instrument]);
  if (row.provider_payment_id) paymentRows.push(["Transaction ID", row.provider_payment_id]);
  paymentRows.push(["Payment status", "Paid"]);

  for (const [label, value] of paymentRows) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...mute);
    doc.text(label, rightColX, rightY);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...ink);
    const wrapped = doc.splitTextToSize(value, colWidth - 105);
    doc.text(wrapped, rightColX + 105, rightY);
    rightY += Math.max(wrapped.length, 1) * 13.5;
  }

  y = Math.max(leftY, rightY) + 22;

  // ── Line items ───────────────────────────────────────────────────────
  doc.setDrawColor(...line);
  doc.setLineWidth(1);
  doc.line(marginX, y, contentRight, y);
  y += 22;

  const col1X = marginX;
  const col2X = marginX + 230;
  const col3X = marginX + 330;
  const col4X = contentRight;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...mute);
  doc.text("DESCRIPTION", col1X, y, { charSpace: 0.5 });
  doc.text("BILLING PERIOD", col2X, y, { charSpace: 0.5 });
  doc.text("SERVICE PERIOD", col3X, y, { charSpace: 0.5 });
  doc.text("AMOUNT", col4X, y, { charSpace: 0.5, align: "right" });
  y += 10;
  doc.setDrawColor(...line);
  doc.line(marginX, y, contentRight, y);
  y += 22;

  const descLines = doc.splitTextToSize(packageName, 200);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...ink);
  doc.text(descLines, col1X, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...mute);
  doc.text(billingPeriodLabel, col2X, y);
  const periodLines = doc.splitTextToSize(servicePeriod, 90);
  doc.text(periodLines, col3X, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  doc.text(amountLabel(row.amount_minor, row.currency), col4X, y, { align: "right" });

  const rowLines = Math.max(descLines.length, periodLines.length, 1);
  y += rowLines * 13 + 12;
  doc.setDrawColor(...line);
  doc.line(marginX, y, contentRight, y);
  y += 28;

  // ── Amount summary ──────────────────────────────────────────────────
  const boxWidth = 230;
  const boxX = contentRight - boxWidth;
  const boxTop = y;
  const summaryRows: Array<[string, string, boolean]> = [
    ["Total", amountLabel(row.amount_minor, row.currency), false],
    ["Amount paid", amountLabel(row.amount_minor, row.currency), false],
    ["Balance", amountLabel(0, row.currency), true],
  ];
  let boxY = boxTop + 24;
  for (const [label, value, emphasize] of summaryRows) {
    doc.setFont("helvetica", emphasize ? "bold" : "normal");
    doc.setFontSize(emphasize ? 12.5 : 10.5);
    doc.setTextColor(...(emphasize ? ink : mute));
    doc.text(label, boxX + 16, boxY);
    doc.setTextColor(...ink);
    doc.text(value, contentRight - 16, boxY, { align: "right" });
    boxY += emphasize ? 24 : 20;
  }
  doc.setFillColor(...sand);
  doc.rect(boxX, boxTop, boxWidth, boxY - boxTop + 4, "F");
  boxY = boxTop + 24;
  for (const [label, value, emphasize] of summaryRows) {
    doc.setFont("helvetica", emphasize ? "bold" : "normal");
    doc.setFontSize(emphasize ? 12.5 : 10.5);
    doc.setTextColor(...(emphasize ? ink : mute));
    doc.text(label, boxX + 16, boxY);
    doc.setTextColor(...ink);
    doc.text(value, contentRight - 16, boxY, { align: "right" });
    boxY += emphasize ? 24 : 20;
  }
  doc.setDrawColor(...ink);
  doc.setLineWidth(0.75);
  doc.line(boxX + 16, boxTop + 44, contentRight - 16, boxTop + 44);

  // ── Footer ───────────────────────────────────────────────────────────
  const footerY = Math.max(boxY + 60, 740);
  doc.setDrawColor(...line);
  doc.setLineWidth(1);
  doc.line(marginX, footerY - 22, contentRight, footerY - 22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...ink);
  doc.text("Thank you for choosing MyFitDesk.", marginX, footerY);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...mute);
  doc.text("This invoice was generated electronically and does not require a signature.", marginX, footerY + 16);
  doc.text("Support: support@myfitdesk.app   ·   myfitdesk.app", marginX, footerY + 32);

  const pdf = doc.output("arraybuffer");
  const safeInvoice = invoiceNumber.replace(/[^a-z0-9-]+/gi, "-");
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeInvoice}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiMonitoring(handleGET);
