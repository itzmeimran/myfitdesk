import { withApiMonitoring } from "@/core/perf/api-monitor";
import { mobileError, mobileJson, responseForThrown, withMobileAuth } from "@/core/http/mobile-api";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { getWhatsAppIntegrationSummary } from "@/features/whatsapp/queries";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { resolveWhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";

/** Settings' compact owner summary uses the same sender resolution as the web. */
async function handleGET(request: Request) {
  return withMobileAuth(request, async () => {
    try {
      const ctx = await getSessionContext(new URL(request.url).searchParams.get("branch") ?? undefined);
      if (ctx.role !== "owner") return mobileError(403, "failed", "Only an owner can view gym connections.");
      const result = await withTransientRetry(await createClient(), async client => {
        const [integration, sender, credits] = await Promise.all([
          getWhatsAppIntegrationSummary(client, ctx.organization.id),
          resolveWhatsAppSender(client, ctx.organization.id).catch(() => ({ mode: "none" as const, reason: "Sending is unavailable." })),
          getWhatsAppCreditSummary(client, ctx.organization.id).catch(() => null),
        ]);
        const status = resolveWhatsAppConnectionStatus(integration, sender);
        // Return only the display contract; sender credentials and diagnostic details stay on the server.
        return { canSend: status.canSend, label: status.label, creditBalance: credits?.balance ?? null };
      }, "api/mobile/settings: connections");
      return mobileJson({ result });
    } catch (error) { return responseForThrown(error, "settings.read"); }
  });
}

export const GET = withApiMonitoring(handleGET);
