import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

export type WhatsAppIntegrationSummary = {
  status: "connected" | "disconnected" | "error";
  businessName: string | null;
  phoneNumberE164: string | null;
  wabaId: string | null;
  phoneNumberId: string | null;
  connectedAt: string | null;
  lastError: string | null;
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
    .select("status, business_name, phone_number_e164, waba_id, phone_number_id, connected_at, last_error")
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
  };
}

export type WhatsAppMessageRow = {
  id: string;
  memberName: string | null;
  phoneNumberE164: string;
  templateName: string | null;
  status: "queued" | "sent" | "delivered" | "read" | "failed";
  createdAt: string;
};

/** Feature: the gym owner can eventually see a Member/Message/Status list —
 * this backs that list (Settings shows the most recent few for now). */
export async function listRecentWhatsAppMessages(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 8,
): Promise<WhatsAppMessageRow[]> {
  const { data, error } = await supabase
    .from("whatsapp_messages")
    .select("id, member_id, phone_number_e164, template_name, status, created_at")
    .eq("organization_id", organizationId)
    .eq("direction", "outbound")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    // Same not-yet-migrated case as getWhatsAppIntegrationSummary above.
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
  }));
}
