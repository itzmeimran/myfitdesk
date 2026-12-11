import { recordGymDownload } from "@/core/auth/gym-downloads";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { loadInvoiceParty, renderInvoicePdf } from "@/features/billing/invoice-pdf";
import {
  buildSubscriptionInvoiceView,
  SUBSCRIPTION_INVOICE_COLUMNS,
  type SubscriptionInvoiceRow,
} from "@/features/billing/subscription-invoice-view";

/**
 * The subscription invoice — a gym owner's proof of what they paid
 * MyFitDesk for their own SaaS package. The layout (the "MyFitDesk Invoice"
 * Claude Design) lives in features/billing/invoice-pdf.ts and the values in
 * features/billing/subscription-invoice-view.ts, which the WhatsApp purchase
 * confirmation also uses; this route only checks who is asking.
 */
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
    .select(SUBSCRIPTION_INVOICE_COLUMNS)
    .eq("id", paymentId)
    .eq("organization_id", ctx.organization.id)
    .eq("status", "succeeded")
    .maybeSingle();

  if (error || !data?.invoice_number) return new Response("Invoice not found", { status: 404 });

  const invoiceNumber = data.invoice_number;
  const party = await loadInvoiceParty(supabase, ctx.organization.id, data.initiated_by);
  if (!party) return new Response("Invoice not found", { status: 404 });

  const pdf = renderInvoicePdf(
    buildSubscriptionInvoiceView(party, data as unknown as SubscriptionInvoiceRow, invoiceNumber),
  );

  const safeInvoice = invoiceNumber.replace(/[^a-z0-9-]+/gi, "-");
  await recordGymDownload(ctx.organization.id, "billing/invoice", paymentId);
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeInvoice}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiMonitoring(handleGET);
