import type { OverviewData } from "@/features/whatsapp/overview-data";
import { computeHealthRows } from "@/features/whatsapp/health";
import {
  buildAttentionItems,
  buildAutomationSummary,
  buildCreditBreakdown,
  buildMessageFunnel,
  buildSystemStatus,
  type OverviewSignals,
} from "@/features/whatsapp/overview-logic";
import { zonedDayIso } from "@/core/dates/timezone";
import { OverviewSummary } from "@/features/whatsapp/components/overview/OverviewSummary";
import { MonthlyPerformance } from "@/features/whatsapp/components/overview/MonthlyPerformance";
import { AttentionNeeded } from "@/features/whatsapp/components/overview/AttentionNeeded";
import { AutomationsSummary } from "@/features/whatsapp/components/overview/AutomationsSummary";
import { CreditUsageBreakdown } from "@/features/whatsapp/components/overview/CreditUsageBreakdown";
import { SystemStatusStepper } from "@/features/whatsapp/components/overview/SystemStatusStepper";
import { CreditPricing } from "@/features/whatsapp/components/overview/CreditPricing";
import { WhatsAppCreditCheckout } from "@/features/whatsapp/components/WhatsAppCreditCheckout";

/**
 * The WhatsApp Overview, rendered from already-loaded data. Split from
 * OverviewTab (which only loads) so the whole composition can be driven with
 * fixtures — every connected/disconnected, healthy/low/empty state — without a
 * database. The WhatsApp module's landing tab — a summary and an operational health
 * check, not a message log (that is History's job, so no recent-activity feed
 * here). It answers, without a click: is WhatsApp connected, are automations
 * running, how many credits are left, and does anything need me?
 *
 * All the judgement (credit level, funnel, attention list, system status,
 * automation summary) lives in overview-logic.ts and is unit-tested; this file
 * only gathers the facts into one `OverviewSignals` sheet and lays the pieces
 * out. Each data section is loaded independently (overview-data.ts), so a
 * failing query leaves that one section saying so rather than crashing the
 * tab or showing a zero it doesn't know.
 */
export function OverviewView({ data, timezone }: { data: OverviewData; timezone: string }) {
  const { now, status, credits, stats, automations } = data;

  const statusData = status.ok ? status.data : null;
  const creditsData = credits.ok ? credits.data : null;
  const statsData = stats.ok ? stats.data : null;

  const integration = statusData?.integration ?? null;
  const deliveryTracked = Boolean(integration?.lastWebhookAt);
  const funnel = statsData ? buildMessageFunnel(statsData, { deliveryTracked }) : null;
  const breakdown = statsData ? buildCreditBreakdown(statsData.creditsByOrigin) : null;

  const signals: OverviewSignals = {
    now,
    connection: statusData
      ? {
          canSend: statusData.connection.canSend,
          mode: statusData.connection.mode,
          errored: integration?.status === "error",
          errorText: integration?.status === "error" ? (integration.lastError ?? null) : null,
          businessName: integration?.businessName ?? null,
        }
      : null,
    automation: statusData
      ? statusData.autoState.enabled
        ? { enabled: true, blockedReason: null }
        : { enabled: false, blockedReason: statusData.autoState.reason }
      : null,
    credits: creditsData ? { balance: creditsData.summary.balance, level: creditsData.level } : null,
    messages:
      statsData && funnel
        ? {
            attempted: funnel.attempted,
            sent: statsData.sent,
            recentFailures: statsData.recentFailures,
            lastFailedDate: statsData.lastFailedAt ? zonedDayIso(statsData.lastFailedAt, timezone) : null,
          }
        : null,
    queue: statusData ? { backlog: statusData.backlog } : null,
    worker: statusData ? { lastRunAt: statusData.platformStatus?.lastQueueDrainAt ?? null } : null,
    expiryScan: statusData
      ? {
          expected: Boolean(
            integration?.autoNotificationsEnabled && (integration.expiryReminderEnabled || integration.expiredReminderEnabled),
          ),
          lastRunAt: statusData.platformStatus?.lastReminderCronAt ?? null,
        }
      : null,
    delivery: statusData
      ? {
          lastEventAt: integration?.lastWebhookAt ?? null,
          subscriptionError: statusData.platformStatus?.managedWebhookSubscriptionError ?? null,
        }
      : null,
  };

  const systemStatus = statusData ? buildSystemStatus(signals) : null;
  const attention = buildAttentionItems(signals);
  // "All clear" is only claimed when every section actually loaded.
  const allLoaded = status.ok && credits.ok && stats.ok;

  const automationSummary =
    automations.ok && statusData
      ? buildAutomationSummary({
          autoNotificationsEnabled: Boolean(integration?.autoNotificationsEnabled),
          blockedReason: statusData.autoState.enabled ? null : statusData.autoState.reason,
          expiryRemindersOn: Boolean(integration?.expiryReminderEnabled),
          expiryReminderDays: integration?.expiryReminderDays ?? 3,
          expiredNoticeOn: Boolean(integration?.expiredReminderEnabled),
          upcomingExpiryCount: automations.data.upcomingExpiryCount,
          dailyBrief: automations.data.dailyBrief,
          creditBalance: creditsData?.summary.balance ?? null,
          timeZone: timezone,
          now,
        })
      : null;

  const technicalRows =
    statusData && creditsData
      ? computeHealthRows({
          integration: statusData.integration,
          sender: statusData.sender,
          platformStatus: statusData.platformStatus,
          queueBacklog: statusData.backlog,
          creditBalance: creditsData.summary.balance,
          rates: creditsData.rates,
        })
      : null;

  return (
    <div className="flex flex-col gap-6">
      <OverviewSummary
        connectionStep={systemStatus?.steps[0] ?? null}
        automationStep={systemStatus?.steps[1] ?? null}
        credits={
          creditsData
            ? {
                balance: creditsData.summary.balance,
                purchasedTotal: creditsData.summary.purchasedTotal,
                level: creditsData.level,
              }
            : null
        }
        creditsUsedThisMonth={statsData ? statsData.creditsUsed : null}
      />

      <MonthlyPerformance funnel={funnel} truncated={Boolean(statsData?.truncated)} />

      <AttentionNeeded items={attention} allClear={allLoaded} />

      <div className="grid gap-6 md:grid-cols-2">
        <AutomationsSummary summary={automationSummary} />
        <CreditUsageBreakdown breakdown={breakdown} />
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <SystemStatusStepper status={systemStatus} technicalRows={technicalRows} />
        <CreditPricing rates={creditsData?.rates ?? null} />
      </div>

      {creditsData ? (
        <WhatsAppCreditCheckout packages={creditsData.packages} level={creditsData.level} />
      ) : (
        <p id="buy-credits" className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          We couldn&apos;t load the credit packs just now. Refresh the page to try again.
        </p>
      )}
    </div>
  );
}
