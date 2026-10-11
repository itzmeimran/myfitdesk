import { withApiMonitoring } from "@/core/perf/api-monitor";
import { GET as buildInvoicePdfResponse } from "@/app/api/inventory-invoices/[invoiceId]/route";
import { withMobileAuth } from "@/core/http/mobile-api";

/** Bearer-authenticated facade over the canonical product-sale invoice PDF.
 * One renderer guarantees the PDF Android shares is the one web downloads
 * and the automatic WhatsApp invoice sends. */
async function handleGET(request: Request, context: { params: Promise<{ invoiceId: string }> }) {
  return withMobileAuth(request, async () => buildInvoicePdfResponse(request, context));
}

export const GET = withApiMonitoring(handleGET);
