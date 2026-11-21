import type { OverviewData } from "./overview-data";
import {
  buildAttentionItems,
  buildAutomationSummary,
  buildCreditBreakdown,
  buildMessageFunnel,
  buildSystemStatus,
  type OverviewSignals,
} from "@/features/whatsapp/overview-logic";
import { zonedDayIso } from "@/core/dates/timezone";
import { isDailyBriefPaused } from "@/features/owner-notifications/config";
import { publicEnv } from "@/core/config/public";

/** Shared display model for the web view and native API. Never return sender credentials. */
export function buildOverviewPresentation(data: OverviewData, timezone: string) {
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
          tokenExpiresAt: integration?.tokenExpiresAt ?? null,
          canReconnect: Boolean(
            publicEnv.NEXT_PUBLIC_META_APP_ID && publicEnv.NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID,
          ),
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
    queue: statusData ? { backlog: statusData.backlog, oldestDueAt: statusData.oldestDueAt } : null,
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
          // The owner daily brief is switched off, so it is not listed or scheduled.
          dailyBrief: isDailyBriefPaused() ? null : automations.data.dailyBrief,
          creditBalance: creditsData?.summary.balance ?? null,
          timeZone: timezone,
          now,
        })
      : null;

  return { creditsData, creditsUsedThisMonth: statsData?.creditsUsed ?? null, 
    funnel, breakdown, systemStatus, attention, allLoaded, automationSummary,
    truncated: Boolean(statsData?.truncated) };
}
