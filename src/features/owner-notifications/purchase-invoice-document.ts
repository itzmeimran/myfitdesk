import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { loadInvoiceParty, renderInvoicePdf } from "@/features/billing/invoice-pdf";
import {
  buildSubscriptionInvoiceView,
  SUBSCRIPTION_INVOICE_COLUMNS,
  type SubscriptionInvoiceRow,
} from "@/features/billing/subscription-invoice-view";
import { buildWhatsAppCreditInvoiceView } from "@/features/whatsapp/credit-receipt";

export type PurchaseInvoiceDocument = {
  /** The PDF bytes, ready to upload to Meta as the template's document header. */
  pdf: Buffer;
  /** What the owner sees the attachment called, e.g. `MFD-2026-00012.pdf`. */
  filename: string;
};

/**
 * The invoice PDF for one settled MyFitDesk purchase — a subscription payment
 * or a WhatsApp credit pack — for the purchase-confirmation WhatsApp message.
 *
 * It is built from exactly the same view builders the Download buttons use
 * (`buildSubscriptionInvoiceView`, `buildWhatsAppCreditInvoiceView`), so the
 * owner is never sent a different document than the one on screen.
 *
 * Takes the worker's service client, not a signed-in user's: it only reads
 * the organization's own row, which the caller already scoped by id.
 *
 * Returns null when the purchase, its invoice number or the billing party
 * can't be found. Rendering is synchronous and throws on a real bug, which the
 * dispatcher's retry handling then sees.
 */
export async function buildPurchaseInvoiceDocument(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; platformPaymentId: string | null; creditPurchaseId: string | null },
): Promise<PurchaseInvoiceDocument | null> {
  let view;
  if (params.platformPaymentId) {
    const { data } = await supabase
      .from("platform_payments")
      .select(SUBSCRIPTION_INVOICE_COLUMNS)
      .eq("id", params.platformPaymentId)
      .eq("organization_id", params.organizationId)
      .eq("status", "succeeded")
      .maybeSingle();
    if (!data?.invoice_number) return null;
    const party = await loadInvoiceParty(supabase, params.organizationId, data.initiated_by);
    if (!party) return null;
    view = buildSubscriptionInvoiceView(party, data as unknown as SubscriptionInvoiceRow, data.invoice_number);
  } else if (params.creditPurchaseId) {
    const { data } = await supabase
      .from("whatsapp_credit_purchases")
      .select("id, credits, amount_minor, currency, status, paid_at, provider_payment_id, provider_metadata, initiated_by, invoice_number")
      .eq("id", params.creditPurchaseId)
      .eq("organization_id", params.organizationId)
      .eq("status", "succeeded")
      .maybeSingle();
    if (!data?.invoice_number) return null;
    const party = await loadInvoiceParty(supabase, params.organizationId, data.initiated_by);
    if (!party) return null;
    view = buildWhatsAppCreditInvoiceView(party, data, data.invoice_number);
  } else {
    return null;
  }

  const pdf = Buffer.from(renderInvoicePdf(view));
  const filename = `${view.invoiceNumber.replace(/[^a-z0-9-]+/gi, "-")}.pdf`;
  return { pdf, filename };
}
