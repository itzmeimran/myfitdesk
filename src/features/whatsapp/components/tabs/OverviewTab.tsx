import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { publicEnv } from "@/core/config/public";
import {
  getWhatsAppIntegrationSummary,
  getWhatsAppPlatformStatus,
  getWhatsAppQueueBacklog,
  getWhatsAppMonthlyStats,
} from "@/features/whatsapp/queries";
import { getWhatsAppCreditSummary, getWhatsAppCreditRates, listWhatsAppCreditPackages } from "@/features/whatsapp/credits";
import { resolveAutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { computeHealthRows } from "@/features/whatsapp/health";
import { automationStatusLabel, STATUS_TONE_CLASS, STATUS_DOT_CLASS } from "@/features/whatsapp/status-labels";
import { WhatsAppConnectButton } from "@/features/whatsapp/components/WhatsAppConnectButton";
import { WhatsAppConnectedActions } from "@/features/whatsapp/components/WhatsAppConnectedActions";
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

  // Three real states, not two: a gym can have its own connected WABA, be
  // falling back to MyFitDesk's managed sender (no WABA of its own but
  // still able to send), or have neither. `resolveWhatsAppSender` is the
  // exact function the send path itself calls, so this can never disagree
  // with what actually happens when a message goes out.
  const connected = integration?.status === "connected";
  const usingManagedSender = !connected && sender.mode === "managed";
  const appId = publicEnv.NEXT_PUBLIC_META_APP_ID ?? null;
  const configId = publicEnv.NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID ?? null;
  const metaConfigured = Boolean(appId && configId);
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
      {/* Connection — three real states: the gym's own connected WABA,
          MyFitDesk's managed sender as a fallback (no WABA of its own but
          still sendable), or neither. Sender mode shown here is whichever
          resolveWhatsAppSender actually resolved, never a fixed label. */}
      <div className="flex flex-col gap-4 bg-ink p-4 text-paper md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
              <span
                aria-hidden
                className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${
                  connected || usingManagedSender ? "bg-[#3fc79a]" : integration?.status === "error" ? "bg-accent" : "bg-mute3"
                }`}
              />
              <span
                className={
                  connected || usingManagedSender ? "text-[#3fc79a]" : integration?.status === "error" ? "text-accent" : "text-mute3"
                }
              >
                WhatsApp Connected: {connected ? "Yes" : "No"}
                {usingManagedSender ? " (via MyFitDesk)" : ""}
              </span>
            </span>
            <p className="max-w-md text-[12.5px] leading-relaxed text-paper/80">
              Sender mode:{" "}
              <strong>{connected ? "Your own WhatsApp Business number" : usingManagedSender ? "MyFitDesk (shared)" : "None"}</strong>
            </p>
            {connected ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                {integration.businessName ?? "Your WhatsApp Business number"}
                {integration.phoneNumberE164 ? ` · ${integration.phoneNumberE164}` : ""}
              </p>
            ) : integration?.status === "error" && integration.lastError ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">{integration.lastError}</p>
            ) : usingManagedSender ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                You haven&apos;t connected your own WhatsApp Business number yet, so messages send from
                MyFitDesk&apos;s own shared number instead — still billed against your own credits below.
                Connect your own number any time to switch.
              </p>
            ) : (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                Messages send from your own WhatsApp Business number through Meta&apos;s official Cloud API,
                or from MyFitDesk&apos;s shared number as a fallback once that&apos;s configured.
              </p>
            )}
          </div>

          {!connected ? (
            metaConfigured && appId && configId ? (
              <WhatsAppConnectButton appId={appId} configId={configId} />
            ) : (
              <p className="max-w-xs text-[11px] leading-relaxed font-semibold text-paper/60">
                Connecting your own number isn&apos;t switched on for this deployment yet.
              </p>
            )
          ) : null}
        </div>

        {connected ? (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t-[1.5px] border-paper/15 pt-4 text-[12.5px] sm:grid-cols-3">
              <FieldOnInk label="WABA ID" value={integration.wabaId ?? "—"} mono />
              <FieldOnInk label="Phone number ID" value={integration.phoneNumberId ?? "—"} mono />
              <FieldOnInk
                label="Connected"
                value={
                  integration.connectedAt
                    ? new Date(integration.connectedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
                    : "—"
                }
              />
            </div>
            <WhatsAppConnectedActions />
          </>
        ) : null}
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

function FieldOnInk({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-paper/50">{label}</span>
      <span className={`truncate font-bold text-paper ${mono ? "font-mono text-[11px]" : "text-[12.5px]"}`}>{value}</span>
    </div>
  );
}
