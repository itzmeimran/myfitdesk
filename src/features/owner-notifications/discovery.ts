import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { toE164 } from "@/core/phone/normalize";
import { zonedDayIso } from "@/core/dates/timezone";
import { buildOwnerAppLink } from "./app-links";
import {
  isDailyBriefPaused,
  DEFAULT_CREDIT_THRESHOLDS,
  OWNER_NOTIFICATION_TEMPLATES,
  type OwnerNotificationType,
} from "./config";
import {
  calendarDayDifference,
  currentCreditThreshold,
  currentInactivityMilestone,
  isWithinDeliveryWindow,
  localDateParts,
  ownerNotificationKeys,
  subscriptionReminderStage,
  subscriptionReminderStatus,
  whatsappCreditCycle,
} from "./rules";

type Client = SupabaseClient<Database>;

type SettingsRow = Database["public"]["Tables"]["owner_whatsapp_automation_settings"]["Row"] & {
  organizations: {
    id: string;
    name: string;
    default_timezone: string;
    deletion_requested_at: string | null;
  } | null;
};

type OwnerRow = Pick<
  Database["public"]["Tables"]["staff_memberships"]["Row"],
  | "organization_id"
  | "user_id"
  | "first_name"
  | "last_name"
  | "phone_e164"
  | "created_at"
  | "activated_at"
  | "deletion_requested_at"
  | "access_status"
>;

type SubscriptionRow = {
  organization_id: string;
  status: "trialing" | "active" | "cancelled";
  current_period_end: string;
  package_id: string | null;
  platform_packages: { name: string } | null;
};

type Job = {
  organization_id: string;
  recipient_user_id: string;
  phone_number_e164: string;
  template_name: string;
  notification_type: OwnerNotificationType;
  scheduled_for: string;
  idempotency_key: string;
  payload: Record<string, unknown>;
  deep_link: string;
  web_fallback_url: string;
};

export type OwnerNotificationSkipReason =
  | "NO_OWNER_PHONE"
  | "INVALID_OWNER_PHONE"
  | "NO_APP_BASE_URL"
  | "AUTOMATION_DISABLED"
  | "NO_WHATSAPP_CREDITS"
  | "ACCOUNT_INELIGIBLE"
  | "NOT_DUE";

export type OwnerNotificationDiscoverySummary = {
  organizations: number;
  candidates: number;
  queued: number;
  duplicate: number;
  skipped: Partial<Record<OwnerNotificationSkipReason, number>>;
};

type DiscoveryOptions = {
  now?: Date;
  organizationId?: string;
  organizationIds?: string[];
  onlyType?: OwnerNotificationType;
  forceDeliveryWindow?: boolean;
};

const DISCOVERY_PAGE_SIZE = 250;

function bump(summary: OwnerNotificationDiscoverySummary, reason: OwnerNotificationSkipReason) {
  summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1;
}

function makeJob(input: {
  type: OwnerNotificationType;
  organizationId: string;
  ownerUserId: string;
  phone: string;
  scheduledFor: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
}): Job | null {
  const config = OWNER_NOTIFICATION_TEMPLATES[input.type];
  const link = buildOwnerAppLink(config.destination);
  if (!link) return null;
  return {
    organization_id: input.organizationId,
    recipient_user_id: input.ownerUserId,
    phone_number_e164: input.phone,
    template_name: config.templateName,
    notification_type: input.type,
    scheduled_for: input.scheduledFor,
    idempotency_key: input.idempotencyKey,
    payload: input.payload,
    deep_link: link,
    web_fallback_url: link,
  };
}

async function discoverOwnerNotificationsForSettings(
  supabase: Client,
  settings: SettingsRow[],
  options: DiscoveryOptions,
): Promise<OwnerNotificationDiscoverySummary> {
  const now = options.now ?? new Date();
  const summary: OwnerNotificationDiscoverySummary = {
    organizations: 0,
    candidates: 0,
    queued: 0,
    duplicate: 0,
    skipped: {},
  };

  const organizationIds = settings.map((row) => row.organization_id);
  summary.organizations = organizationIds.length;
  if (organizationIds.length === 0) return summary;

  const [ownersResult, subscriptionsResult, balancesResult, activityResult] = await Promise.all([
    supabase
      .from("staff_memberships")
      .select(
        "organization_id, user_id, first_name, last_name, phone_e164, created_at, activated_at, deletion_requested_at, access_status",
      )
      .in("organization_id", organizationIds)
      .eq("role", "owner")
      .order("created_at", { ascending: true }),
    supabase
      .from("organization_subscriptions")
      .select(
        "organization_id, status, current_period_end, package_id, platform_packages!organization_subscriptions_package_id_fkey(name)",
      )
      .in("organization_id", organizationIds),
    supabase
      .from("whatsapp_credit_balances")
      .select("organization_id, balance, purchased_total, used_total")
      .in("organization_id", organizationIds),
    supabase
      .from("owner_activity_state")
      .select("organization_id, owner_user_id, last_active_at, inactivity_cycle_started_at")
      .in("organization_id", organizationIds),
  ]);

  for (const result of [ownersResult, subscriptionsResult, balancesResult, activityResult]) {
    if (result.error) throw new Error(`Couldn't discover owner notifications: ${result.error.message}`);
  }

  const ownerByOrganization = new Map<string, OwnerRow>();
  for (const owner of (ownersResult.data ?? []) as OwnerRow[]) {
    if (!ownerByOrganization.has(owner.organization_id)) ownerByOrganization.set(owner.organization_id, owner);
  }
  const subscriptionByOrganization = new Map(
    ((subscriptionsResult.data ?? []) as unknown as SubscriptionRow[]).map((row) => [row.organization_id, row]),
  );
  const balanceByOrganization = new Map(
    (balancesResult.data ?? []).map((row) => [row.organization_id, row]),
  );
  const activityByOwner = new Map(
    (activityResult.data ?? []).map((row) => [`${row.organization_id}:${row.owner_user_id}`, row]),
  );

  const jobs: Job[] = [];
  const wants = (type: OwnerNotificationType) => !options.onlyType || options.onlyType === type;

  for (const setting of settings) {
    const organization = setting.organizations;
    const owner = ownerByOrganization.get(setting.organization_id);
    if (
      !organization ||
      organization.deletion_requested_at ||
      !owner ||
      owner.deletion_requested_at ||
      owner.access_status !== "active"
    ) {
      bump(summary, "ACCOUNT_INELIGIBLE");
      continue;
    }

    if (!owner.phone_e164) {
      bump(summary, "NO_OWNER_PHONE");
      console.info("[owner-whatsapp] notification skipped", {
        organizationId: organization.id,
        reason: "NO_OWNER_PHONE",
      });
      continue;
    }
    const phone = toE164(owner.phone_e164);
    if (!phone) {
      bump(summary, "INVALID_OWNER_PHONE");
      console.info("[owner-whatsapp] notification skipped", {
        organizationId: organization.id,
        reason: "INVALID_OWNER_PHONE",
      });
      continue;
    }

    const timeZone = organization.default_timezone || "Asia/Kolkata";
    const { date: localDate } = localDateParts(now, timeZone);
    const insideWindow =
      options.forceDeliveryWindow || isWithinDeliveryWindow(now, timeZone, setting.daily_brief_time);
    const subscription = subscriptionByOrganization.get(organization.id);
    const subscriptionEndDate = subscription ? zonedDayIso(subscription.current_period_end, timeZone) : null;
    const accountExpired = subscriptionEndDate
      ? calendarDayDifference(localDate, subscriptionEndDate) < 0
      : false;
    const balance = balanceByOrganization.get(organization.id);
    const scheduledFor = now.toISOString();

    if (wants("daily_breif")) {
      if (isDailyBriefPaused() || !setting.daily_brief_enabled) bump(summary, "AUTOMATION_DISABLED");
      else if (!insideWindow) bump(summary, "NOT_DUE");
      else if (accountExpired) bump(summary, "ACCOUNT_INELIGIBLE");
      else if (!balance || balance.balance <= 0) bump(summary, "NO_WHATSAPP_CREDITS");
      else {
        summary.candidates += 1;
        const job = makeJob({
          type: "daily_breif",
          organizationId: organization.id,
          ownerUserId: owner.user_id,
          phone,
          scheduledFor,
          idempotencyKey: ownerNotificationKeys.dailyBrief(organization.id, localDate),
          payload: { localDate, timeZone },
        });
        if (job) jobs.push(job);
        else bump(summary, "NO_APP_BASE_URL");
      }
    }

    if (wants("subscription_expiry_reminder") && subscription && subscriptionEndDate) {
      const daysRemaining = calendarDayDifference(localDate, subscriptionEndDate);
      const stage = subscriptionReminderStage(daysRemaining);
      if (!insideWindow || !stage) bump(summary, "NOT_DUE");
      else {
        summary.candidates += 1;
        const job = makeJob({
          type: "subscription_expiry_reminder",
          organizationId: organization.id,
          ownerUserId: owner.user_id,
          phone,
          scheduledFor,
          idempotencyKey: ownerNotificationKeys.subscriptionExpiry(organization.id, subscriptionEndDate, stage),
          payload: {
            expectedPeriodEnd: subscription.current_period_end,
            expiryDate: subscriptionEndDate,
            stage,
            status: subscriptionReminderStatus(stage),
            planName: subscription.platform_packages?.name ?? "MyFitDesk",
            timeZone,
          },
        });
        if (job) jobs.push(job);
        else bump(summary, "NO_APP_BASE_URL");
      }
    }

    if (wants("owner_inactivity_reminder")) {
      if (!setting.inactivity_alerts_enabled) bump(summary, "AUTOMATION_DISABLED");
      else if (!insideWindow) bump(summary, "NOT_DUE");
      else if (accountExpired || !subscription) bump(summary, "ACCOUNT_INELIGIBLE");
      else {
        const activity = activityByOwner.get(`${organization.id}:${owner.user_id}`);
        const lastActiveAt = activity?.last_active_at ?? owner.activated_at ?? owner.created_at;
        const cycleStartedAt = activity?.inactivity_cycle_started_at ?? lastActiveAt;
        const lastActiveDate = zonedDayIso(lastActiveAt, timeZone);
        const milestone = currentInactivityMilestone(calendarDayDifference(lastActiveDate, localDate));
        if (!milestone) bump(summary, "NOT_DUE");
        else {
          summary.candidates += 1;
          const job = makeJob({
            type: "owner_inactivity_reminder",
            organizationId: organization.id,
            ownerUserId: owner.user_id,
            phone,
            scheduledFor,
            idempotencyKey: ownerNotificationKeys.inactivity(organization.id, owner.user_id, cycleStartedAt, milestone),
            payload: { cycleStartedAt, milestone, timeZone },
          });
          if (job) jobs.push(job);
          else bump(summary, "NO_APP_BASE_URL");
        }
      }
    }

    if (wants("whatsapp_credits_low")) {
      if (!setting.low_credit_alerts_enabled) bump(summary, "AUTOMATION_DISABLED");
      else if (accountExpired || !subscription || !balance || whatsappCreditCycle(balance) === 0) bump(summary, "ACCOUNT_INELIGIBLE");
      else {
        const threshold = currentCreditThreshold(balance.balance, DEFAULT_CREDIT_THRESHOLDS);
        if (threshold === null) bump(summary, "NOT_DUE");
        else {
          summary.candidates += 1;
          const creditCycle = whatsappCreditCycle(balance);
          const job = makeJob({
            type: "whatsapp_credits_low",
            organizationId: organization.id,
            ownerUserId: owner.user_id,
            phone,
            scheduledFor,
            idempotencyKey: ownerNotificationKeys.lowCredits(organization.id, creditCycle, threshold),
            payload: { threshold, creditCycle, observedBalance: balance.balance },
          });
          if (job) jobs.push(job);
          else bump(summary, "NO_APP_BASE_URL");
        }
      }
    }
  }

  if (jobs.length > 0) {
    const { data: inserted, error } = await supabase.rpc("enqueue_owner_whatsapp_notifications", { p_jobs: jobs });
    if (error) throw new Error(`Couldn't enqueue owner WhatsApp notifications: ${error.message}`);
    summary.queued = inserted ?? 0;
    summary.duplicate = jobs.length - summary.queued;
    if (summary.queued > 0) console.info("[owner-whatsapp] notification discovery completed", {
      organizations: summary.organizations,
      candidates: summary.candidates,
      queued: summary.queued,
      duplicate: summary.duplicate,
      skipped: summary.skipped,
    });
  }

  return summary;
}

function mergeDiscoverySummary(
  total: OwnerNotificationDiscoverySummary,
  page: OwnerNotificationDiscoverySummary,
) {
  total.organizations += page.organizations;
  total.candidates += page.candidates;
  total.queued += page.queued;
  total.duplicate += page.duplicate;
  for (const [reason, count] of Object.entries(page.skipped)) {
    const key = reason as OwnerNotificationSkipReason;
    total.skipped[key] = (total.skipped[key] ?? 0) + (count ?? 0);
  }
}

/**
 * Walks the tenant settings in bounded pages. Keeping each related owner,
 * subscription, balance and activity lookup scoped to 250 organizations
 * avoids PostgREST row caps and oversized `in(...)` URLs as the SaaS grows.
 */
export async function discoverOwnerNotifications(
  supabase: Client,
  options: DiscoveryOptions = {},
): Promise<OwnerNotificationDiscoverySummary> {
  const total: OwnerNotificationDiscoverySummary = {
    organizations: 0,
    candidates: 0,
    queued: 0,
    duplicate: 0,
    skipped: {},
  };

  let offset = 0;
  while (true) {
    let settingsQuery = supabase
      .from("owner_whatsapp_automation_settings")
      .select("*, organizations(id, name, default_timezone, deletion_requested_at)")
      .order("organization_id", { ascending: true })
      .range(offset, offset + DISCOVERY_PAGE_SIZE - 1);
    if (options.organizationId) settingsQuery = settingsQuery.eq("organization_id", options.organizationId);
    if (options.organizationIds) {
      if (options.organizationIds.length === 0) return total;
      settingsQuery = settingsQuery.in("organization_id", options.organizationIds);
    }

    const { data, error } = await settingsQuery;
    if (error) throw new Error(`Couldn't load owner automation settings: ${error.message}`);
    const settings = (data ?? []) as unknown as SettingsRow[];
    if (settings.length === 0) break;

    const page = await discoverOwnerNotificationsForSettings(supabase, settings, options);
    mergeDiscoverySummary(total, page);
    if (settings.length < DISCOVERY_PAGE_SIZE || options.organizationId) break;
    offset += DISCOVERY_PAGE_SIZE;
  }

  if (total.queued > 0) console.info("[owner-whatsapp] paginated discovery completed", {
    organizations: total.organizations,
    candidates: total.candidates,
    queued: total.queued,
    duplicate: total.duplicate,
    skipped: total.skipped,
  });
  return total;
}
