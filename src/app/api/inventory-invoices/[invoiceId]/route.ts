import { recordGymDownload } from "@/core/auth/gym-downloads";
import { withApiMonitoring } from "@/core/perf/api-monitor";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getSaleInvoice } from "@/features/inventory/invoice-queries";
import { buildSaleInvoicePdf } from "@/features/inventory/sale-invoice-pdf-server";

/**
 * A product-sale invoice as a PDF. The one source for Download, for the share
 * sheet and (later) for the automatic WhatsApp send, so all three hand the
 * customer byte-for-byte the same document.
 *
 * Owner and staff only — the same people who can record the sale. RLS on the
 * caller's own client does the branch scoping: an invoice from a branch the
 * caller cannot see is simply not found.
 */
async function handleGET(
  _request: Request,
  { params }: { params: Promise<{ invoiceId: string }> },
) {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner" && ctx.role !== "staff") return new Response("Not found", { status: 404 });

  const { invoiceId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId)) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const view = await getSaleInvoice(supabase, ctx.organization, invoiceId);
  if (!view) return new Response("Invoice not found", { status: 404 });

  const pdf = await buildSaleInvoicePdf(view);
  const safeName = view.invoiceNumber.replace(/[^a-z0-9-]+/gi, "-");
  await recordGymDownload(ctx.organization.id, "inventory/invoice", invoiceId);
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeName}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiMonitoring(handleGET);
