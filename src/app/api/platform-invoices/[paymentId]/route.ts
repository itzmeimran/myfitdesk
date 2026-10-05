import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { describeInstrument } from "@/features/payment-gateway/instrument";
import {
  invoiceAmountLabel,
  invoiceDateLabel,
  loadInvoiceParty,
  renderInvoicePdf,
  type InvoiceView,
} from "@/features/billing/invoice-pdf";

/**
 * The subscription invoice — a gym owner's proof of what they paid
 * MyFitDesk for their own SaaS package. The layout (the "MyFitDesk Invoice"
 * Claude Design) lives in features/billing/invoice-pdf.ts, shared with the
 * WhatsApp credits invoice; this route only gathers the real values for it.
 */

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

  const party = await loadInvoiceParty(supabase, ctx.organization.id, row.initiated_by);
  if (!party) return new Response("Invoice not found", { status: 404 });

  const instrument = describeInstrument(row.provider_metadata as Record<string, unknown> | null);
  const paidOn = invoiceDateLabel(row.paid_at, party.timeZone);
  const total = invoiceAmountLabel(row.amount_minor, row.currency);

  const paymentRows: InvoiceView["paymentRows"] = [["Payment date", paidOn]];
  if (instrument) paymentRows.push(["Method", instrument]);
  if (row.provider_payment_id) paymentRows.push(["Transaction ID", row.provider_payment_id]);
  paymentRows.push(["Status", "Paid", true]);

  const pdf = renderInvoicePdf({
    title: "Subscription Invoice",
    invoiceNumber,
    invoiceDate: paidOn,
    paidOn,
    total,
    gymName: party.gymName,
    billingContact: party.billingContact,
    addressLines: party.addressLines,
    phone: party.phone,
    email: party.email,
    paymentRows,
    table: {
      headers: ["Description", "Billing cycle", "Service period", "Amount"],
      cells: [
        row.platform_packages?.name ?? "MyFitDesk subscription",
        capitalize(row.platform_packages?.billing_period) ?? "—",
        `${invoiceDateLabel(row.period_start, party.timeZone)} – ${invoiceDateLabel(row.period_end, party.timeZone)}`,
        total,
      ],
      widths: [null, 110, 215, 80],
    },
    totals: "subscription",
    balanceDue: invoiceAmountLabel(0, row.currency),
  });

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
