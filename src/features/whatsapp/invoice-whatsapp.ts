import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { getSaleInvoice } from "@/features/inventory/invoice-queries";
import { buildSaleInvoicePdf } from "@/features/inventory/sale-invoice-pdf-server";
import { uploadWhatsAppMedia } from "@/features/whatsapp/server/graph-client";

export type InventoryInvoiceSend = {
  /** The Meta media id the `inventory_purchase_receipt` template's DOCUMENT header references. */
  mediaId: string;
  /** What the customer sees the attachment called, e.g. `INV-2026-0004.pdf`. */
  filename: string;
  /** Every named parameter the approved template's body uses — keep in step with
   * `namedParameters` on this template's entry in meta-managed-templates.ts. */
  namedVariables: Record<string, string>;
};

/**
 * Everything the `inventory_purchase_receipt` send needs beyond what is on the
 * queued row: the invoice rendered as a PDF and uploaded to Meta (the header),
 * and the body's two variables. The PDF is the very document the Download
 * button and the share sheet hand out (`renderSaleInvoicePdf`), so a customer
 * never receives a different invoice by WhatsApp than the one on screen.
 *
 * Returns null (never throws) when the invoice can't be loaded. Rendering and
 * upload failures do throw, so the queue's own transient-vs-permanent retry
 * classification handles them instead of a silently missing attachment.
 */
export async function buildInventoryInvoiceSend(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; invoiceId: string; phoneNumberId: string; accessToken: string },
): Promise<InventoryInvoiceSend | null> {
  const { data: organization } = await supabase
    .from("organizations")
    .select("*")
    .eq("id", params.organizationId)
    .maybeSingle();
  if (!organization) return null;

  const view = await getSaleInvoice(supabase, organization, params.invoiceId);
  if (!view) return null;

  const pdf = Buffer.from(await buildSaleInvoicePdf(view));
  const filename = `${view.invoiceNumber}.pdf`;
  const { mediaId } = await uploadWhatsAppMedia(params.phoneNumberId, params.accessToken, pdf, "application/pdf", filename);

  return {
    mediaId,
    filename,
    namedVariables: { invoice_number: view.invoiceNumber, gym_name: organization.name },
  };
}
