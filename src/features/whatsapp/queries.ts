import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError, isMissingColumnError } from "@/core/db/missing-table";

export type WhatsAppIntegrationSummary = {
  status: "connected" | "disconnected" | "error";
  businessName: string | null;
  phoneNumberE164: string | null;
  wabaId: string | null;
  phoneNumberId: string | null;
  connectedAt: string | null;
  lastError: string | null;
  autoNotificationsEnabled: boolean;
  expiryReminderEnabled: boolean;
  expiryReminderDays: number;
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
      "status, business_name, phone_number_e164, waba_id, phone_number_id, connected_at, last_error, auto_notifications_enabled, expiry_reminder_enabled, expiry_reminder_days",
    )
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    // migration 0006 may not be applied yet — treat it the same as "never
    // connected" rather than crashing the whole Settings page.
    if (isMissingTableError(error)) return null;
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
    lastError: data.last_error,
    // Both columns are migration 0062 — a deployment that hasn't applied it
    // yet still gets a row back (0006 predates it), just without these two
    // fields; default to "off, 3 days" rather than throwing.
    autoNotificationsEnabled: data.auto_notifications_enabled ?? false,
    expiryReminderEnabled: data.expiry_reminder_enabled ?? false,
    expiryReminderDays: data.expiry_reminder_days ?? 3,
  };
}

export type WhatsAppMessageRow = {
  id: string;
  memberName: string | null;
  phoneNumberE164: string;
  templateName: string | null;
  status: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped";
  createdAt: string;
  origin: "single" | "bulk" | "cron_reminder" | "auto_receipt" | "webhook_inbound";
  creditsUsed: number;
  errorMessage: string | null;
};

export type WhatsAppMessageStatusFilter = "all" | "sent" | "delivered" | "read" | "failed" | "queued" | "skipped";

/** Admin dashboard's message list — filterable by status (spec section 11),
 * newest first. `getWhatsAppIntegrationSummary`'s "not yet migrated" fallback
 * shape is reused here since both tables come from the same migration. */
export async function listWhatsAppMessages(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  filter: WhatsAppMessageStatusFilter,
  limit = 50,
): Promise<WhatsAppMessageRow[]> {
  let query = supabase
    .from("whatsapp_messages")
    .select("id, member_id, phone_number_e164, template_name, status, created_at, origin, credits_used, error_message")
    .eq("organization_id", organizationId)
    .eq("direction", "outbound")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (filter !== "all") query = query.eq("status", filter);

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load WhatsApp message history: ${error.message}`);
  }
  const rows = data ?? [];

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
    memberName: r.member_id ? (namesById.get(r.member_id) ?? null) : null,
    phoneNumberE164: r.phone_number_e164,
    templateName: r.template_name,
    status: r.status,
    createdAt: r.created_at,
    origin: r.origin ?? "single",
    creditsUsed: r.credits_used ?? 0,
    errorMessage: r.error_message,
  }));
}

/** The compact Settings-page card's "recent messages" list — a thin call
 * into listWhatsAppMessages (below) with the "all statuses" filter and a
 * smaller limit, so the query logic exists in exactly one place. */
export async function listRecentWhatsAppMessages(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 8,
): Promise<WhatsAppMessageRow[]> {
  return listWhatsAppMessages(supabase, organizationId, "all", limit);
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
