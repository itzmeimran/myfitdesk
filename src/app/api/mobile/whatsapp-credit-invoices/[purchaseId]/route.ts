import { withApiMonitoring } from "@/core/perf/api-monitor";
import { GET as buildCreditInvoiceResponse } from "@/app/api/whatsapp-credit-invoices/[purchaseId]/route";
import { withMobileAuth } from "@/core/http/mobile-api";

/** Bearer-authenticated facade over the canonical WhatsApp credit invoice PDF,
 * so the file Android shares is the one the web History tab downloads. */
async function handleGET(request: Request, context: { params: Promise<{ purchaseId: string }> }) {
  return withMobileAuth(request, async () => buildCreditInvoiceResponse(request, context));
}

export const GET = withApiMonitoring(handleGET);
