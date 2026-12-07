import "server-only";
import { historyMessageContent, type HistoricalRun } from "./message-content";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError, isMissingColumnError, isMissingFunctionError } from "@/core/db/missing-table";
import { startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { addDaysIso, todayIsoInTimeZone } from "@/core/membership/status";
import { findRenewedTermKeys } from "@/features/subscriptions/renewed-members";
import {
  aggregateMessageRows,
  EMPTY_MONTHLY_STATS,
  RECENT_FAILURE_WINDOW_HOURS,
  type MonthlyMessageStats,
  type OverviewMessageRow,
} from "./overview-logic";

export type WhatsAppIntegrationSummary = {
  status: "connected" | "disconnected" | "error";
  businessName: string | null;
  phoneNumberE164: string | null;
  wabaId: string | null;
  phoneNumberId: string | null;
  connectedAt: string | null;
  tokenExpiresAt: string | null;
  lastError: string | null;
  autoNotificationsEnabled: boolean;
  expiryReminderEnabled: boolean;
  expiryReminderDays: number;
  expiredReminderEnabled: boolean;
  receiptEnabled: boolean;
  lastWebhookAt: string | null;
  lastReminderScanAt: string | null;
  lastReminderQueued: number | null;
  lastReminderSkipped: number | null;
} | null;

/**
 * Display-safe columns only. Since migration 0046 the access token is not
 * on this table at all — it lives in `whatsapp_secrets`, whose only policy
 * is owner-only, because RLS is row-level and this table is readable by
 * owner-or-staff (audit M-14). Sending code reads it through
 * `server/secrets.ts` and never returns it to a component.
 */
export async function getWhatsAppIntegrationSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<WhatsAppIntegrationSummary> {
  const { data, error } = await supabase
    .from("whatsapp_integrations")
    .select(
      "status, business_name, phone_number_e164, waba_id, phone_number_id, connected_at, token_expires_at, last_error, auto_notifications_enabled, expiry_reminder_enabled, expiry_reminder_days, expired_reminder_enabled, receipt_enabled, last_webhook_at, last_reminder_scan_at, last_reminder_queued, last_reminder_skipped",
    )
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    // migration 0006 may not be applied yet — treat it the same as "never
    // connected" rather than crashing the whole page. Also guard the
    // column-level version of the same problem: this select list spans
    // migrations 0006 through 0076, so a deployment that has the table but
    // is missing one of the later columns (0062/0069/0076) must degrade the
    // same way, not throw — a bare isMissingTableError check here was a real
    // bug (found in this pass): PostgREST returns a *column*-level error
    // code (PGRST204/42703) for a missing column, which isMissingTableError
    // does not match, so it fell through to the generic throw and took down
    // every page that calls this (Settings, /dashboard/whatsapp, the Bulk
    // Reminders page's getChannelAvailability) with it.
    if (isMissingTableError(error) || isMissingColumnError(error)) return null;
    throw new Error(`Failed to load the WhatsApp integration: ${error.message}`);
  }
  if (!data) return null;

  return {
    status: data.status,
    businessName: data.business_name,
    phoneNumberE164: data.phone_number_e164,
    wabaId: data.waba_id,
    phoneNumberId: data.phone_number_id,
    connectedAt: data.connected_at,
    tokenExpiresAt: data.token_expires_at,
    lastError: data.last_error,
    // These columns arrived across several migrations (0062/0069/0076) after
    // the table itself (0006) — a deployment that hasn't applied one yet
    // still gets a row back, just without that field; default rather than
    // throwing.
    autoNotificationsEnabled: data.auto_notifications_enabled ?? false,
    expiryReminderEnabled: data.expiry_reminder_enabled ?? false,
    expiryReminderDays: data.expiry_reminder_days ?? 3,
    expiredReminderEnabled: data.expired_reminder_enabled ?? false,
    receiptEnabled: data.receipt_enabled ?? true,
    lastWebhookAt: data.last_webhook_at ?? null,
    lastReminderScanAt: data.last_reminder_scan_at ?? null,
    lastReminderQueued: data.last_reminder_queued ?? null,
    lastReminderSkipped: data.last_reminder_skipped ?? null,
  };
}

export type WhatsAppMessageRow = {
  id: string;
  memberName: string | null;
  phoneNumberE164: string;
  templateName: string | null;
  messageContent: string | null;
  category: "utility" | "marketing" | "authentication";
  status: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped";
  origin: "single" | "bulk" | "cron_reminder" | "auto_receipt" | "auto_invoice" | "auto_welcome" | "owner_notification" | "webhook_inbound";
  recipientRole: string | null;
  notificationType: string | null;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  creditsUsed: number;
  errorCode: string | null;
  errorMessage: string | null;
  metaMessageId: string | null;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  /** Which number actually sent this message — this gym's own connected
   * WABA, or MyFitDesk's managed one (see server/sender-resolution.ts).
   * Null for a row written before this column existed, or one that never
   * reached a send attempt. */
  senderMode: "own_waba" | "managed" | null;
};

export type WhatsAppMessageStatusFilter =
  | "all"
  | "queued"
  | "processing"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "skipped";

export type WhatsAppMessageFilters = {
  status?: WhatsAppMessageStatusFilter;
  category?: "utility" | "marketing" | "authentication";
  origin?: WhatsAppMessageRow["origin"];
  templateName?: string;
  /** Inclusive, calendar-date (YYYY-MM-DD) bounds — compared against
   * `created_at` as UTC-midnight boundaries, same simplification the rest of
   * this app's date-range filters use for a "pick a range" UI rather than a
   * precise per-org-timezone one (this is a filter convenience, not a
   * billing boundary). */
  from?: string;
  to?: string;
  /** Precise `created_at` instant bounds (inclusive start, exclusive end),
   * as full ISO timestamps — unlike `from`/`to` above, these are exact, so
   * `listRecentWhatsAppMessages` uses them to bound "today" in the gym's own
   * timezone rather than UTC midnight. */
  fromInstant?: string;
  toInstant?: string;
};

export type PaginatedWhatsAppMessages = {
  messages: WhatsAppMessageRow[];
  total: number;
  page: number;
  pageSize: number;
};

const MESSAGE_COLUMNS =
  "id, member_id, phone_number_e164, template_name, category, status, created_at, sent_at, delivered_at, read_at, origin, recipient_role, notification_type, credits_used, error_code, error_message, meta_message_id, attempts, max_attempts, next_attempt_at, sender_mode, payload, bulk_run_id";

async function historicRunBodies(
  supabase: SupabaseClient<Database>, organizationId: string,
  rows: { bulk_run_id: string | null; payload: Record<string, unknown> | null }[],
) {
  const ids = [...new Set(rows.flatMap(row => row.bulk_run_id && row.payload && !("messageContent" in row.payload) ? [row.bulk_run_id] : []))];
  const runs = new Map<string, HistoricalRun>();
  if (ids.length) {
    const { data } = await supabase.from("bulk_communication_runs")
      .select("id, message_template, meta_template_name, template_language, template_parameter_format, scheduled_at")
      .eq("organization_id", organizationId).eq("channel", "whatsapp").in("id", ids);
    for (const run of data ?? []) runs.set(run.id, run);
  }
  return runs;
}

/**
 * Admin dashboard's message list — filterable by status/category/origin/
 * template/date range (spec section 11), newest first. Name/phone search is
 * applied by the caller over this page's results (see MessageHistoryTab) —
 * a member's display name doesn't live on this table, so it can't be a
 * database-level filter without a join this list doesn't otherwise need.
 * `getWhatsAppIntegrationSummary`'s "not yet migrated" fallback shape is
 * reused here since both tables come from the same migration.
 */
export async function listWhatsAppMessages(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  filters: WhatsAppMessageStatusFilter | WhatsAppMessageFilters,
  limit = 50,
): Promise<WhatsAppMessageRow[]> {
  const f: WhatsAppMessageFilters = typeof filters === "string" ? { status: filters } : filters;

  let query = supabase
    .from("whatsapp_messages")
    .select(MESSAGE_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("direction", "outbound")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (f.status && f.status !== "all") query = query.eq("status", f.status);
  if (f.category) query = query.eq("category", f.category);
  if (f.origin) query = query.eq("origin", f.origin);
  if (f.templateName) query = query.eq("template_name", f.templateName);
  if (f.from) query = query.gte("created_at", `${f.from}T00:00:00.000Z`);
  if (f.to) query = query.lte("created_at", `${f.to}T23:59:59.999Z`);
  if (f.fromInstant) query = query.gte("created_at", f.fromInstant);
  if (f.toInstant) query = query.lt("created_at", f.toInstant);

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return [];
    throw new Error(`Failed to load WhatsApp message history: ${error.message}`);
  }
  const rows = data ?? [];

  const runs = await historicRunBodies(supabase, organizationId, rows);
  const memberIds = [...new Set(rows.map((r) => r.member_id).filter((id): id is string => Boolean(id)))];
  const namesById = new Map<string, string>();
  if (memberIds.length > 0) {
    const { data: members } = await supabase.from("members").select("id, first_name, last_name").in("id", memberIds);
    for (const m of members ?? []) {
      namesById.set(m.id, [m.first_name, m.last_name].filter(Boolean).join(" "));
    }
  }

  return rows.map((r) => ({
    id: r.id,
    memberName: r.member_id ? (namesById.get(r.member_id) ?? null) : r.recipient_role === "owner" ? "Gym owner" : null,
    phoneNumberE164: r.phone_number_e164,
    templateName: r.template_name,
    messageContent: historyMessageContent(r.payload, r.template_name, runs.get(r.bulk_run_id ?? "")),
    category: r.category ?? "utility",
    status: r.status,
    origin: r.origin ?? "single",
    recipientRole: r.recipient_role ?? null,
    notificationType: r.notification_type ?? null,
    createdAt: r.created_at,
    sentAt: r.sent_at,
    deliveredAt: r.delivered_at,
    readAt: r.read_at,
    creditsUsed: r.credits_used ?? 0,
    errorCode: r.error_code,
    errorMessage: r.error_message,
    metaMessageId: r.meta_message_id,
    attempts: r.attempts ?? 0,
    maxAttempts: r.max_attempts ?? 0,
    nextAttemptAt: r.next_attempt_at,
    senderMode: r.sender_mode ?? null,
  }));
}

/**
 * One honest, database-paginated page for Message History. The History UI
 * always supplies one local-calendar-day range, so it never downloads an
 * arbitrary slice of the entire audit trail and calls that a page. Count,
 * status filtering and pagination all happen in the same RLS-scoped query.
 */
export async function listWhatsAppMessagePage(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  filters: WhatsAppMessageFilters,
  page = 1,
  pageSize = 25,
): Promise<PaginatedWhatsAppMessages> {
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;

  let query = supabase
    .from("whatsapp_messages")
    .select(MESSAGE_COLUMNS, { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("direction", "outbound");

  if (filters.status && filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.category) query = query.eq("category", filters.category);
  if (filters.origin) query = query.eq("origin", filters.origin);
  if (filters.templateName) query = query.eq("template_name", filters.templateName);
  if (filters.from) query = query.gte("created_at", `${filters.from}T00:00:00.000Z`);
  if (filters.to) query = query.lte("created_at", `${filters.to}T23:59:59.999Z`);
  if (filters.fromInstant) query = query.gte("created_at", filters.fromInstant);
  if (filters.toInstant) query = query.lt("created_at", filters.toInstant);

  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) {
      return { messages: [], total: 0, page: 1, pageSize: safePageSize };
    }
    throw new Error(`Failed to load WhatsApp message history: ${error.message}`);
  }

  const total = count ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / safePageSize));
  if (safePage > lastPage) {
    return listWhatsAppMessagePage(supabase, organizationId, filters, lastPage, safePageSize);
  }

  const rows = data ?? [];
  const runs = await historicRunBodies(supabase, organizationId, rows);
  const memberIds = [...new Set(rows.map((row) => row.member_id).filter((id): id is string => Boolean(id)))];
  const namesById = new Map<string, string>();
  if (memberIds.length > 0) {
    const { data: members } = await supabase.from("members").select("id, first_name, last_name").in("id", memberIds);
    for (const member of members ?? []) {
      namesById.set(member.id, [member.first_name, member.last_name].filter(Boolean).join(" "));
    }
  }

  return {
    messages: rows.map((row) => ({
      id: row.id,
      memberName: row.member_id ? (namesById.get(row.member_id) ?? null) : row.recipient_role === "owner" ? "Gym owner" : null,
      phoneNumberE164: row.phone_number_e164,
      templateName: row.template_name,
      messageContent: historyMessageContent(row.payload, row.template_name, runs.get(row.bulk_run_id ?? "")),
      category: row.category ?? "utility",
      status: row.status,
      origin: row.origin ?? "single",
      recipientRole: row.recipient_role ?? null,
      notificationType: row.notification_type ?? null,
      createdAt: row.created_at,
      sentAt: row.sent_at,
      deliveredAt: row.delivered_at,
      readAt: row.read_at,
      creditsUsed: row.credits_used ?? 0,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      metaMessageId: row.meta_message_id,
      attempts: row.attempts ?? 0,
      maxAttempts: row.max_attempts ?? 0,
      nextAttemptAt: row.next_attempt_at,
      senderMode: row.sender_mode ?? null,
    })),
    total,
    page: safePage,
    pageSize: safePageSize,
  };
}

/** The compact Settings-page card's "recent messages" list — today's
 * messages only (in the gym's own timezone), newest first, capped at 10.
 * A gym that hasn't sent anything today gets an empty list rather than
 * yesterday's (or last week's) messages resurfacing here — the point of
 * this card is "what's happening right now", not a history browser (that's
 * /dashboard/whatsapp's own Message History tab). */
export async function listRecentWhatsAppMessages(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  timeZone: string,
  limit = 10,
): Promise<WhatsAppMessageRow[]> {
  const todayStr = todayIsoInTimeZone(timeZone);
  const fromInstant = startOfZonedDayUtcIso(todayStr, timeZone);
  const toInstant = startOfZonedDayUtcIso(addDaysIso(todayStr, 1), timeZone);
  return listWhatsAppMessages(supabase, organizationId, { status: "all", fromInstant, toInstant }, limit);
}

export type WhatsAppPlatformStatus = {
  lastReminderCronAt: string | null;
  lastReminderCronOrganizations: number | null;
  lastQueueDrainAt: string | null;
  lastQueueDrainSent: number | null;
  lastQueueDrainFailed: number | null;
  lastQueueDrainSkipped: number | null;
  lastQueueDrainBatches: number | null;
  /** When Meta last confirmed (POST /{waba_id}/subscribed_apps) that this
   * app is subscribed to the managed WABA's webhook events — migration 0082.
   * Not proof events are actually arriving (that's
   * whatsapp_integrations.last_webhook_at); only proof the subscription call
   * itself last succeeded. */
  managedWebhookSubscribedAt: string | null;
  /** The most recent error from that same subscription call, cleared on the
   * next success. Null alongside managedWebhookSubscribedAt also null means
   * it has simply never been attempted (no managed send has happened yet). */
  managedWebhookSubscriptionError: string | null;
} | null;

/**
 * The one platform-wide signal in this whole module (migration 0076) — is
 * the shared cron/queue-worker infrastructure actually running at all, which
 * is equally true for every org since one Vercel Cron invocation serves
 * every tenant. Degrades to null on a deployment that hasn't applied 0076,
 * or has never had a cron run yet — the Health section reads null as "no
 * data yet", not an error.
 */
export async function getWhatsAppPlatformStatus(supabase: SupabaseClient<Database>): Promise<WhatsAppPlatformStatus> {
  const { data, error } = await supabase
    .from("whatsapp_platform_status")
    .select(
      "last_reminder_cron_at, last_reminder_cron_organizations, last_queue_drain_at, last_queue_drain_sent, last_queue_drain_failed, last_queue_drain_skipped, last_queue_drain_batches, managed_webhook_subscribed_at, managed_webhook_subscription_error",
    )
    .eq("id", "singleton")
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return null;
    throw new Error(`Failed to load WhatsApp platform status: ${error.message}`);
  }
  if (!data) return null;

  return {
    lastReminderCronAt: data.last_reminder_cron_at,
    lastReminderCronOrganizations: data.last_reminder_cron_organizations,
    lastQueueDrainAt: data.last_queue_drain_at,
    lastQueueDrainSent: data.last_queue_drain_sent,
    lastQueueDrainFailed: data.last_queue_drain_failed,
    lastQueueDrainSkipped: data.last_queue_drain_skipped,
    lastQueueDrainBatches: data.last_queue_drain_batches,
    managedWebhookSubscribedAt: data.managed_webhook_subscribed_at,
    managedWebhookSubscriptionError: data.managed_webhook_subscription_error,
  };
}

/** Live count of what's still sitting in the send queue for this org right
 * now — not persisted anywhere, computed on read, since a backlog changes
 * constantly and a stale cached count would be actively misleading on a
 * "why isn't this sending" panel. */
export async function getWhatsAppQueueBacklog(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("direction", "outbound")
    .in("status", ["queued", "processing"]);

  if (error) {
    if (isMissingTableError(error)) return 0;
    throw new Error(`Failed to load the WhatsApp queue backlog: ${error.message}`);
  }
  return count ?? 0;
}

/** Include when the oldest job was actually due, so idle time, future work
 * and retry cooldowns cannot masquerade as a delivery outage. */
export async function getWhatsAppQueueHealth(supabase: SupabaseClient<Database>, organizationId: string) {
  const { data, error } = await supabase.rpc("whatsapp_queue_health", { p_organization_id: organizationId });
  if (!error && data) return data;
  if (error && isMissingFunctionError(error)) return { backlog: await getWhatsAppQueueBacklog(supabase, organizationId) };
  throw new Error(`Failed to load WhatsApp queue status: ${error?.message ?? "No status returned"}`);
}

export type { MonthlyMessageStats as WhatsAppMonthlyStats } from "./overview-logic";

/** PostgREST caps a response at 1,000 rows regardless of what is asked for,
 * so a bare select silently under-counts any gym that sends more than that in
 * a month — and the page would still look confident. Stats are therefore
 * scanned in pages. */
const STATS_PAGE_SIZE = 1000;
/** Hard ceiling on the scan (30,000 messages). Past it the figures are a
 * floor and the result says so (`truncated`). */
const STATS_MAX_PAGES = 30;

/**
 * This calendar month's outbound messages, folded in one pass into the status
 * buckets, the credit spend by origin, and the recent-failure signal the
 * Overview's Attention Needed / System Status use — one scan feeds all of
 * them rather than a query per card. Every figure is scoped to `organizationId`
 * and read through the caller's RLS client.
 *
 * The scan starts at the earlier of "start of this month" and the recent-
 * failure window, so a failure from two days ago still counts on the 1st of
 * the month; month totals are then cut by `created_at` in the aggregation.
 * See `aggregateMessageRows` / `buildMessageFunnel` (overview-logic.ts) for
 * how the buckets become the sent → delivered → read funnel.
 */
export async function getWhatsAppMonthlyStats(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  monthStartIso: string,
  now: Date = new Date(),
): Promise<MonthlyMessageStats> {
  const monthStartMs = Date.parse(monthStartIso);
  const failureWindowStartMs = now.getTime() - RECENT_FAILURE_WINDOW_HOURS * 60 * 60_000;
  const scanFromIso = new Date(Math.min(monthStartMs, failureWindowStartMs)).toISOString();

  const { data: totals, error: totalsError } = await supabase.rpc("whatsapp_monthly_statistics", {
    p_organization_id: organizationId,
    p_month_start: monthStartIso,
    p_failure_start: new Date(failureWindowStartMs).toISOString(),
  });
  if (!totalsError && totals) return totals;
  if (!totalsError || !isMissingFunctionError(totalsError)) {
    throw new Error(`Failed to load this month's WhatsApp stats: ${totalsError?.message ?? "No aggregate returned"}`);
  }
  // Code-first rollout compatibility while the database still lacks 0108.

  const rows: OverviewMessageRow[] = [];
  let truncated = false;

  for (let page = 0; page < STATS_MAX_PAGES; page += 1) {
    const from = page * STATS_PAGE_SIZE;
    const { data, error } = await supabase
      .from("whatsapp_messages")
      .select("status, credits_used, origin, created_at")
      .eq("organization_id", organizationId)
      .eq("direction", "outbound")
      .gte("created_at", scanFromIso)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + STATS_PAGE_SIZE - 1);

    if (error) {
      if (isMissingTableError(error) || isMissingColumnError(error)) return { ...EMPTY_MONTHLY_STATS };
      throw new Error(`Failed to load this month's WhatsApp stats: ${error.message}`);
    }

    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < STATS_PAGE_SIZE) break;
    if (page === STATS_MAX_PAGES - 1) truncated = true;
  }

  return aggregateMessageRows(rows, { monthStartMs, failureWindowStartMs, truncated });
}

/**
 * Distinct members who will get a membership-expiry reminder inside the next
 * `days` days — what the Overview's Automations card calls "N members". It
 * mirrors the reminder discovery's own eligibility (still-active term, not
 * already renewed, live member with a phone who hasn't opted out) so the
 * number promised is the number the cron will actually message; it does not
 * enqueue or send anything.
 */
export async function countUpcomingMemberExpiries(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  todayIso: string,
  days: number,
): Promise<number> {
  const { data, error } = await supabase
    .from("member_subscriptions")
    .select(
      "id, member_id, group_id, end_date, members!inner(phone_e164, whatsapp_opt_out, status, deleted_at)",
    )
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .is("deleted_at", null)
    // Strictly after today: the expiry day itself is already "Expired" (see
    // deriveMembershipStatus) and the reminder ladder never has a rung on it.
    .gt("end_date", todayIso)
    .lte("end_date", addDaysIso(todayIso, Math.max(1, Math.trunc(days))))
    .is("members.deleted_at", null)
    .eq("members.status", "active")
    .eq("members.whatsapp_opt_out", false)
    .not("members.phone_e164", "is", null)
    .limit(1000);

  if (error) throw new Error(`Failed to count upcoming expiries: ${error.message}`);

  const expiring = (data ?? []).map((row) => ({
    member_id: row.member_id,
    group_id: row.group_id,
    end_date: row.end_date,
  }));
  if (expiring.length === 0) return 0;

  const renewedKeys = await findRenewedTermKeys(supabase, organizationId, expiring);
  const eligible = new Set<string>();
  for (const term of expiring) {
    const key = term.group_id ? `${term.member_id}:${term.group_id}` : term.member_id;
    if (!renewedKeys.has(key)) eligible.add(term.member_id);
  }
  return eligible.size;
}

/** Failed automated-reminder sends since the most recent scan — the
 * Automations tab's "Failed" count for the expiry ladder/post-expiry notice.
 * `sinceIso` is that org's own `last_reminder_scan_at` (null = no scan
 * recorded yet, so there is nothing to count). */
export async function countReminderFailuresSince(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  sinceIso: string | null,
): Promise<number> {
  if (!sinceIso) return 0;
  const { count, error } = await supabase
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("origin", "cron_reminder")
    .eq("status", "failed")
    .gte("created_at", sinceIso);

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return 0;
    throw new Error(`Failed to load reminder failure count: ${error.message}`);
  }
  return count ?? 0;
}

/** When this org's automatic payment receipt last fired — the Automations
 * tab's "Last triggered" for that card. Null means never (or not yet
 * migrated). */
export async function getLastAutoReceiptAt(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("whatsapp_messages")
    .select("created_at")
    .eq("organization_id", organizationId)
    .eq("origin", "auto_receipt")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return null;
    throw new Error(`Failed to load the last automatic receipt: ${error.message}`);
  }
  return data?.created_at ?? null;
}

export type AutoReceiptStatus = "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped";

/**
 * The automatic-WhatsApp-receipt status for a batch of payments, keyed by
 * payment id — one query for a whole page of transactions rather than one per
 * row. Absence of an entry means no automatic receipt row exists yet, which
 * is a real state: the send is scheduled with `after()`, so there is a short
 * window after a payment lands where nothing has been written.
 *
 * Degrades to an empty map on a deployment that hasn't applied migration 0069
 * — the Receipt sheet then just shows its manual share actions, which is the
 * pre-0069 behaviour.
 */
export async function listAutoReceiptStatuses(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  paymentIds: string[],
): Promise<Map<string, AutoReceiptStatus>> {
  if (paymentIds.length === 0) return new Map();

  const { data, error } = await supabase
    .from("whatsapp_messages")
    .select("payment_id, status")
    .eq("organization_id", organizationId)
    .eq("origin", "auto_receipt")
    .in("payment_id", paymentIds);

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return new Map();
    throw new Error(`Failed to load WhatsApp receipt statuses: ${error.message}`);
  }

  const out = new Map<string, AutoReceiptStatus>();
  for (const row of data ?? []) {
    if (row.payment_id) out.set(row.payment_id, row.status as AutoReceiptStatus);
  }
  return out;
}

/**
 * Whether automatic product-sale invoices are switched on for this gym
 * (`whatsapp_integrations.invoice_enabled`, migration 0111). Read on its own
 * rather than added to the integration summary's select list: a deployment
 * that has not applied 0111 yet would otherwise lose the whole summary (and
 * every WhatsApp screen with it) over one missing column. Missing column or
 * row means "on" — the same default the migration gives.
 */
export async function getInvoiceAutomationEnabled(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("whatsapp_integrations")
    .select("invoice_enabled")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) return true;
  return data?.invoice_enabled ?? true;
}

/** When the last automatic invoice message was created, for the Automations tab. */
export async function getLastAutoInvoiceAt(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("whatsapp_messages")
    .select("created_at")
    .eq("organization_id", organizationId)
    .eq("origin", "auto_invoice")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data?.created_at ?? null;
}
