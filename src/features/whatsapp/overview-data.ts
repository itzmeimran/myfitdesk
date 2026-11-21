import "server-only";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { startOfMonthUtcIso } from "@/core/dates/timezone";
import { todayIsoInTimeZone } from "@/core/membership/status";
import {
  countUpcomingMemberExpiries,
  getWhatsAppIntegrationSummary,
  getWhatsAppMonthlyStats,
  getWhatsAppPlatformStatus,
  getWhatsAppQueueHealth,
  type WhatsAppIntegrationSummary,
  type WhatsAppPlatformStatus,
} from "@/features/whatsapp/queries";
import {
  getWhatsAppCreditRates,
  getWhatsAppCreditSummary,
  listWhatsAppCreditPackages,
  type WhatsAppCreditPackage,
  type WhatsAppCreditRates,
  type WhatsAppCreditSummary,
} from "@/features/whatsapp/credits";
import { resolveAutoNotificationState, type AutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { resolveWhatsAppSender, type ResolvedWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { resolveWhatsAppConnectionStatus, type WhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";
import { resolveCreditLevel, type CreditLevel, type MonthlyMessageStats } from "@/features/whatsapp/overview-logic";

/**
 * A section of the Overview either loaded or it didn't. Each section is
 * fetched independently and never throws, so one failing query shows a small
 * "couldn't load" note in that section instead of taking the whole tab (and,
 * through the error boundary, the whole dashboard) down with it — and no
 * component ever has to render a zero it doesn't actually know.
 */
export type Section<T> = { ok: true; data: T } | { ok: false };

async function section<T>(label: string, load: () => Promise<T>): Promise<Section<T>> {
  try {
    return { ok: true, data: await load() };
  } catch (error) {
    console.error(`WhatsApp overview: ${label} failed to load`, error);
    return { ok: false };
  }
}

export type OverviewStatusData = {
  integration: WhatsAppIntegrationSummary;
  sender: ResolvedWhatsAppSender;
  platformStatus: WhatsAppPlatformStatus;
  backlog: number;
  oldestDueAt?: string | null;
  autoState: AutoNotificationState;
  connection: WhatsAppConnectionStatus;
};

export type OverviewCreditsData = {
  summary: WhatsAppCreditSummary;
  rates: WhatsAppCreditRates;
  packages: WhatsAppCreditPackage[];
  level: CreditLevel;
};

export type OverviewAutomationsData = {
  dailyBrief: { enabled: boolean; time: string };
  /** null = not applicable (reminders off) or the count itself failed. */
  upcomingExpiryCount: number | null;
};

export type OverviewData = {
  now: Date;
  timeZone: string;
  status: Section<OverviewStatusData>;
  credits: Section<OverviewCreditsData>;
  stats: Section<MonthlyMessageStats>;
  automations: Section<OverviewAutomationsData>;
};

/**
 * Everything the Overview tab needs, in two parallel waves: the four
 * independent sections first, then — only when expiry reminders are switched
 * on — the one query that depends on them (how many members fall inside the
 * reminder window). Every query is scoped to `organizationId` and runs through
 * the signed-in owner's RLS client; nothing here uses the service role.
 *
 * Reused as-is rather than re-implemented: the integration/credit/platform
 * readers, `resolveAutoNotificationState`, `resolveWhatsAppSender` and
 * `resolveWhatsAppConnectionStatus`.
 */
export async function loadOverviewData(organizationId: string, timeZone: string): Promise<OverviewData> {
  const supabase = await createClient();
  const now = new Date();
  const monthStartIso = startOfMonthUtcIso(timeZone);

  const [status, credits, stats, settings] = await Promise.all([
    section("status", () =>
      withTransientRetry(
        supabase,
        async (client): Promise<OverviewStatusData> => {
          const [integration, platformStatus, queue, autoState, sender] = await Promise.all([
            getWhatsAppIntegrationSummary(client, organizationId),
            getWhatsAppPlatformStatus(client),
            getWhatsAppQueueHealth(client, organizationId),
            resolveAutoNotificationState(client, organizationId),
            resolveWhatsAppSender(client, organizationId),
          ]);
          return {
            integration,
            platformStatus,
            ...queue,
            autoState,
            sender,
            connection: resolveWhatsAppConnectionStatus(integration, sender, now),
          };
        },
        "dashboard/whatsapp/overview#status",
      ),
    ),
    section("credits", () =>
      withTransientRetry(
        supabase,
        async (client): Promise<OverviewCreditsData> => {
          const [summary, rates, packages] = await Promise.all([
            getWhatsAppCreditSummary(client, organizationId),
            getWhatsAppCreditRates(client),
            listWhatsAppCreditPackages(client),
          ]);
          return { summary, rates, packages, level: resolveCreditLevel(summary.balance, rates) };
        },
        "dashboard/whatsapp/overview#credits",
      ),
    ),
    section("monthly stats", () =>
      withTransientRetry(
        supabase,
        (client) => getWhatsAppMonthlyStats(client, organizationId, monthStartIso, now),
        "dashboard/whatsapp/overview#stats",
      ),
    ),
    section("owner automation settings", async () => {
      const { data, error } = await supabase
        .from("owner_whatsapp_automation_settings")
        .select("daily_brief_enabled, daily_brief_time")
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      // No row yet means the defaults the Automations tab already shows:
      // the brief on, at 06:00 IST (the column default).
      return { enabled: data?.daily_brief_enabled ?? true, time: data?.daily_brief_time ?? "06:00:00" };
    }),
  ]);

  let automations: Section<OverviewAutomationsData> = { ok: false };
  if (settings.ok) {
    let upcomingExpiryCount: number | null = null;
    const integration = status.ok ? status.data.integration : null;
    if (integration?.autoNotificationsEnabled && integration.expiryReminderEnabled) {
      const counted = await section("upcoming expiries", () =>
        countUpcomingMemberExpiries(supabase, organizationId, todayIsoInTimeZone(timeZone), integration.expiryReminderDays),
      );
      upcomingExpiryCount = counted.ok ? counted.data : null;
    }
    automations = { ok: true, data: { dailyBrief: settings.data, upcomingExpiryCount } };
  }

  return { now, timeZone, status, credits, stats, automations };
}
