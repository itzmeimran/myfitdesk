import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { saleInvoiceStatus, type SaleInvoiceView } from "./invoice-model";

type Organization = Database["public"]["Tables"]["organizations"]["Row"];

type LineRow = {
  id: string;
  quantity: number;
  unit_price_minor: number;
  discount_minor: number;
  gst_percent: number | null;
  gst_amount_minor: number;
  product: { name: string; sku: string | null } | null;
};

/**
 * Loads one product-sale invoice with its lines and what has been refunded
 * against it. Runs on the caller's own (RLS-scoped) client, so a branch the
 * caller cannot see yields `null` rather than another branch's invoice.
 */
export async function getSaleInvoice(
  supabase: SupabaseClient<Database>,
  organization: Organization,
  invoiceId: string,
): Promise<SaleInvoiceView | null> {
  const { data: invoice, error } = await supabase
    .from("inventory_invoices")
    .select("*")
    .eq("id", invoiceId)
    .eq("organization_id", organization.id)
    .maybeSingle();
  if (error) throw new Error(`Couldn't load the invoice: ${error.message}`);
  if (!invoice) return null;

  const { data: lines, error: linesError } = await supabase
    .from("inventory_sales")
    .select("id, quantity, unit_price_minor, discount_minor, gst_percent, gst_amount_minor, product:inventory_products(name, sku)")
    .eq("organization_id", organization.id)
    .eq("invoice_id", invoice.id)
    .order("created_at")
    .order("id");
  if (linesError) throw new Error(`Couldn't load the invoice lines: ${linesError.message}`);
  const lineRows = (lines ?? []) as unknown as LineRow[];

  // A deployment without the returns table simply has nothing refunded.
  let refundedMinor = 0;
  if (lineRows.length > 0) {
    const { data: refunds } = await supabase
      .from("inventory_returns")
      .select("refund_amount_minor")
      .eq("organization_id", organization.id)
      .in("sale_id", lineRows.map((line) => line.id));
    refundedMinor = (refunds ?? []).reduce((sum, row) => sum + row.refund_amount_minor, 0);
  }

  const addressLines = [
    organization.address_line,
    [organization.city, organization.state, organization.postal_code].filter(Boolean).join(", "),
  ].filter((line): line is string => Boolean(line && line.trim()));
  const contactLine = [organization.contact_phone, organization.contact_email].filter(Boolean).join(" · ") || null;

  return {
    id: invoice.id,
    invoiceNumber: invoice.invoice_number,
    saleDate: invoice.sale_date,
    currency: invoice.currency,
    status: saleInvoiceStatus(invoice.total_minor, refundedMinor),
    paymentMethod: invoice.payment_method,
    customer: { name: invoice.customer_name, code: invoice.customer_code, phone: invoice.customer_phone },
    notes: invoice.notes,
    lines: lineRows.map((line) => ({
      saleId: line.id,
      productName: line.product?.name ?? "Product",
      sku: line.product?.sku ?? null,
      quantity: line.quantity,
      unitPriceMinor: line.unit_price_minor,
      discountMinor: line.discount_minor,
      gstPercent: line.gst_percent,
      gstAmountMinor: line.gst_amount_minor,
    })),
    subtotalMinor: invoice.subtotal_minor,
    discountMinor: invoice.discount_minor,
    gstMinor: invoice.gst_amount_minor,
    totalMinor: invoice.total_minor,
    refundedMinor,
    seller: {
      name: organization.name,
      // Undefined until migration 0112 is applied; treated as no tagline.
      tagline: organization.tagline?.trim() || null,
      logoUrl: organization.logo_url,
      addressLines,
      contactLine,
    },
  };
}
