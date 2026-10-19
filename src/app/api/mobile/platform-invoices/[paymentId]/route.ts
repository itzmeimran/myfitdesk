import { withApiMonitoring } from "@/core/perf/api-monitor";
import { GET as buildPlatformInvoiceResponse } from "@/app/api/platform-invoices/[paymentId]/route";
import { withMobileAuth } from "@/core/http/mobile-api";

/** Bearer-authenticated facade over the canonical subscription invoice PDF, so
 * the file the Android app shares is the one the web billing history downloads
 * (same owner-only and own-organization checks, same layout). */
async function handleGET(request: Request, context: { params: Promise<{ paymentId: string }> }) {
  return withMobileAuth(request, async () => buildPlatformInvoiceResponse(request, context));
}

export const GET = withApiMonitoring(handleGET);
