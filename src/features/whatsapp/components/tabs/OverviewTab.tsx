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
import { computeHealthRows } from "@/features/whatsapp/health";
import { automationStatusLabel, STATUS_TONE_CLASS, STATUS_DOT_CLASS } from "@/features/whatsapp/status-labels";
import { WHATSAPP_SENDER_MODE_LABEL } from "@/features/whatsapp/sender-mode";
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

  const [integration, creditSummary, rates, packages, platformStatus, monthlyStats, autoState] = await withTransientRetry(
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
      ]),
    "dashboard/whatsapp/overview",
  );
  const queueBacklog = await getWhatsAppQueueBacklog(supabase, organizationId);

  const connected = integration?.status === "connected";
  const automation = automationStatusLabel(autoState);
  const healthRows = computeHealthRows({
    integration,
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
      {/* Connection — myfitdesk sender mode is the only one exposed in this
          UI right now; the gym-owned Embedded Signup flow stays fully built
          underneath (WhatsAppConnectButton.tsx etc.) but hidden, per
          sender-mode.ts's own doc comment, so there is no Connect/Disconnect
          affordance here to manage a number a gym doesn't operate itself. */}
      <div className="flex flex-col gap-3 bg-ink p-4 text-paper md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
              <span aria-hidden className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${connected ? "bg-[#3fc79a]" : "bg-mute3"}`} />
              <span className={connected ? "text-[#3fc79a]" : "text-mute3"}>
                WhatsApp Connected: {connected ? "Yes" : "No"}
              </span>
            </span>
            <p className="max-w-md text-[12.5px] leading-relaxed text-paper/80">
              Sender mode: <strong>{WHATSAPP_SENDER_MODE_LABEL.myfitdesk}</strong> — MyFitDesk sends WhatsApp
              messages on your gym&apos;s behalf.
            </p>
            {connected ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                {integration.businessName ?? "Your WhatsApp Business number"}
                {integration.phoneNumberE164 ? ` · ${integration.phoneNumberE164}` : ""}
              </p>
            ) : integration?.status === "error" ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                {integration.lastError ?? "There's a connection problem."}
              </p>
            ) : (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                Nothing to set up on your end — your account will show as connected here once WhatsApp is
                switched on for your gym.
              </p>
            )}
          </div>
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
