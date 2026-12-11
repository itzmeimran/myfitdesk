import { recordGymDownload } from "@/core/auth/gym-downloads";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { loadInvoiceParty, renderInvoicePdf } from "@/features/billing/invoice-pdf";
import { buildWhatsAppCreditInvoiceView, ensureWhatsAppCreditInvoiceNumber } from "@/features/whatsapp/credit-receipt";

/**
 * The invoice for one WhatsApp credit purchase (the "MyFitDesk WhatsApp
 * Credits Invoice" design). Owner-only, scoped to the caller's organization,
 * succeeded purchases only — the same rules as the subscription invoice.
 *
 * Lives outside `features/**` because numbering an older purchase (one that
 * settled before migration 0106 and so has no invoice number yet) needs the
 * service client; the allocator is service-role only on purpose.
 */
async function handleGET(
  _request: Request,
  { params }: { params: Promise<{ purchaseId: string }> },
) {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return new Response("Not found", { status: 404 });

  const { purchaseId } = await params;
  const supabase = await createClient();
  const { data: purchase, error } = await supabase
    .from("whatsapp_credit_purchases")
    .select("id, credits, amount_minor, currency, status, paid_at, provider_payment_id, provider_metadata, initiated_by, invoice_number")
    .eq("id", purchaseId)
    .eq("organization_id", ctx.organization.id)
    .eq("status", "succeeded")
    .maybeSingle();
  if (error || !purchase) return new Response("Invoice not found", { status: 404 });

  const invoiceNumber =
    purchase.invoice_number ?? (await ensureWhatsAppCreditInvoiceNumber(createServiceClient(), purchase.id));
  if (!invoiceNumber) return new Response("Invoice not found", { status: 404 });

  const party = await loadInvoiceParty(supabase, ctx.organization.id, purchase.initiated_by);
  if (!party) return new Response("Invoice not found", { status: 404 });

  const pdf = renderInvoicePdf(buildWhatsAppCreditInvoiceView(party, purchase, invoiceNumber));
  const safeInvoice = invoiceNumber.replace(/[^a-z0-9-]+/gi, "-");
  await recordGymDownload(ctx.organization.id, "whatsapp/invoice", purchaseId);
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeInvoice}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiMonitoring(handleGET);
