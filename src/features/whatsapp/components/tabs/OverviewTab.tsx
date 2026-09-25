import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  getWhatsAppIntegrationSummary,
  getWhatsAppPlatformStatus,
  getWhatsAppQueueBacklog,
  getWhatsAppMonthlyStats,
} from "@/features/whatsapp/queries";
import { getWhatsAppCreditSummary, getWhatsAppCreditRates, listWhatsAppCreditPackages } from "@/features/whatsapp/credits";
import { resolveAutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { resolveWhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";
import { computeHealthRows } from "@/features/whatsapp/health";
import { automationStatusLabel, STATUS_TONE_CLASS, STATUS_DOT_CLASS } from "@/features/whatsapp/status-labels";
import { WhatsAppCreditsPanel } from "@/features/whatsapp/components/WhatsAppCreditsPanel";
import { WhatsAppCreditCheckout } from "@/features/whatsapp/components/WhatsAppCreditCheckout";
import { HealthPanel } from "@/features/whatsapp/components/HealthPanel";
import { KpiBand } from "@/components/KpiBand";
import { SectionHeading } from "@/components/SectionHeading";
import { startOfMonthUtcIso } from "@/core/dates/timezone";

/**
 * The module's landing tab — answers "is WhatsApp working, and do I need to
 * do anything" without a click (spec section 14). Every figure here is real:
 * no chart for its own sake (spec's own "prefer useful counts rather than
 * too many charts"), no fabricated capability.
 */
export async function OverviewTab({ organizationId, timezone }: { organizationId: string; timezone: string }) {
  const supabase = await createClient();
  const monthStartIso = startOfMonthUtcIso(timezone);

  const [integration, creditSummary, rates, packages, platformStatus, monthlyStats, autoState, sender] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getWhatsAppIntegrationSummary(client, organizationId),
        getWhatsAppCreditSummary(client, organizationId),
        getWhatsAppCreditRates(client),
        listWhatsAppCreditPackages(client),
        getWhatsAppPlatformStatus(client),
        getWhatsAppMonthlyStats(client, organizationId, monthStartIso),
        resolveAutoNotificationState(client, organizationId),
        resolveWhatsAppSender(client, organizationId),
      ]),
    "dashboard/whatsapp/overview",
  );
  const queueBacklog = await getWhatsAppQueueBacklog(supabase, organizationId);

  // Sender mode is fixed to "MyFitDesk" for now (product decision): a gym
  // connecting its own WhatsApp Business number is a real, working backend
  // flow (resolveWhatsAppSender, WhatsAppConnectButton, migrations
  // 0064/0075) kept fully intact but deliberately not offered in this UI
  // yet, so it can be switched back on later without rebuilding it. `sender`
  // is still resolved and fed into computeHealthRows below, so health
  // reporting stays accurate for the rare org that already has its own WABA
  // connected from before this UI change — it just isn't something a gym
  // owner can newly opt into from here.
  // The single, authoritative "is WhatsApp connected" answer — see
  // connection-status.ts's own doc comment for why `sender.mode` (not the
  // raw `integration.status`) is what every surface in the app must use.
  const status = resolveWhatsAppConnectionStatus(integration, sender);
  const canSend = status.canSend;
  const automation = automationStatusLabel(autoState);
  const healthRows = computeHealthRows({
    integration,
    sender,
    platformStatus,
    queueBacklog,
    creditBalance: creditSummary.balance,
    rates,
  });
  const lowCredits = creditSummary.balance > 0 && creditSummary.balance < rates.utility * 20;
  const outOfCredits = creditSummary.balance < rates.utility;

  const deliveredOrRead = monthlyStats.delivered + monthlyStats.read;
  const totalAttempted = monthlyStats.sent + monthlyStats.delivered + monthlyStats.read + monthlyStats.failed;
  const deliveryRate = totalAttempted > 0 ? Math.round(((deliveredOrRead + monthlyStats.sent) / totalAttempted) * 100) : null;
  const readRate = totalAttempted > 0 ? Math.round((monthlyStats.read / totalAttempted) * 100) : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Connection — sender mode is a fixed "MyFitDesk" label for now
          (product decision): MyFitDesk sends on the gym's behalf. There is
          deliberately no control here to connect a gym's own WhatsApp
          Business number — that backend flow still exists and still works
          (see the comment above), it just isn't offered from this screen. */}
      <div className="flex flex-col gap-4 bg-ink p-4 text-paper md:p-5">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
            <span
              aria-hidden
              className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${
                canSend ? "bg-positive-on-ink" : integration?.status === "error" ? "bg-accent" : "bg-mute3"
              }`}
            />
            <span className={canSend ? "text-positive-on-ink" : integration?.status === "error" ? "text-accent" : "text-mute3"}>
              WhatsApp Connected: {canSend ? "Yes" : "No"}
            </span>
          </span>
          <p className="max-w-md text-[12.5px] leading-relaxed text-paper/80">
            Sender mode: <strong>MyFitDesk</strong>
          </p>
          {canSend ? (
            <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
              MyFitDesk sends WhatsApp messages on your gym&apos;s behalf, billed against your own credits below.
            </p>
          ) : integration?.status === "error" && integration.lastError ? (
            <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">{integration.lastError}</p>
          ) : (
            <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
              WhatsApp sending isn&apos;t set up for this deployment yet.
            </p>
          )}
        </div>
      </div>

      {/* Automation status */}
      <div className="flex flex-col gap-1.5 border-[1.5px] border-line p-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">WhatsApp Automation</span>
        <span className={`flex items-center gap-2 font-display text-[19px] ${STATUS_TONE_CLASS[automation.tone]}`}>
          <span aria-hidden className={`h-2 w-2 flex-shrink-0 ${STATUS_DOT_CLASS[automation.tone]}`} />
          {automation.label}
        </span>
        <p className="text-[12px] text-mute">{automation.detail}</p>
      </div>

      {/* Credits */}
      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Credits" />
        <WhatsAppCreditsPanel summary={creditSummary} rates={rates} />
        {outOfCredits || lowCredits ? (
          <div className="flex flex-col gap-2 border-[1.5px] border-accent bg-accent/8 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[12px] font-medium text-accent">
              {outOfCredits
                ? "Your WhatsApp credits are running low. Automatic notifications may stop soon."
                : "Your WhatsApp credit balance is getting low — recharge soon to avoid interrupting automatic notifications."}
            </p>
          </div>
        ) : null}
        <WhatsAppCreditCheckout packages={packages} />
      </div>

      {/* Monthly statistics */}
      <div className="flex flex-col gap-3.5">
        <SectionHeading label="This month" />
        <KpiBand
          hero={{ label: "Messages Sent", value: (monthlyStats.sent + monthlyStats.delivered + monthlyStats.read + monthlyStats.failed).toLocaleString("en-IN") }}
          items={[
            { label: "Delivered", value: monthlyStats.delivered.toLocaleString("en-IN") },
            { label: "Read", value: monthlyStats.read.toLocaleString("en-IN") },
            { label: "Failed", value: monthlyStats.failed.toLocaleString("en-IN"), tone: monthlyStats.failed > 0 ? "accent" : "default" },
          ]}
        />
        {deliveryRate !== null ? (
          <p className="text-[11px] text-mute">
            Delivery rate {deliveryRate}% · Read rate {readRate}% · {monthlyStats.creditsUsed.toLocaleString("en-IN")} credits
            used this month
          </p>
        ) : (
          <p className="text-[11px] text-mute">No messages sent yet this month.</p>
        )}
      </div>

      {/* Health */}
      <div className="flex flex-col gap-3.5">
        <SectionHeading label="WhatsApp health" note="Why messaging might not be working" />
        <HealthPanel rows={healthRows} />
      </div>
    </div>
  );
}
