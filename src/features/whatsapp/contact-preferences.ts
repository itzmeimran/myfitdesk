import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { WhatsAppPermissionStatus } from "./permission-status";
import { isMissingTableError } from "@/core/db/missing-table";

type Client = SupabaseClient<Database>;

export async function setWhatsAppContactPreference(
  client: Client,
  input: {
    organizationId: string;
    phoneE164: string;
    status: WhatsAppPermissionStatus;
    source: "manual_member" | "manual_lead" | "inbound_stop";
    subjectType?: "member" | "lead" | null;
    subjectId?: string | null;
    inboundMetaMessageId?: string | null;
  },
): Promise<string | null> {
  const { error } = await client.rpc("set_whatsapp_contact_preference", {
    p_organization_id: input.organizationId,
    p_phone_e164: input.phoneE164,
    p_status: input.status,
    p_source: input.source,
    p_subject_type: input.subjectType ?? null,
    p_subject_id: input.subjectId ?? null,
    p_inbound_meta_message_id: input.inboundMetaMessageId ?? null,
  });
  return error?.message ?? null;
}

/** A missing row is `unknown`, not consent, but preserves existing delivery
 * behaviour. Only an explicit organization-scoped opt-out blocks a send. */
export async function isWhatsAppContactOptedOut(
  client: Client,
  organizationId: string,
  phoneE164: string,
): Promise<{ optedOut: boolean; error: string | null }> {
  const { data, error } = await client
    .from("whatsapp_contact_preferences")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("phone_e164", phoneE164)
    .maybeSingle();

  // Additive rollout: application deploys remain send-compatible until the
  // serial migration lands. Once the table exists, any real read failure is
  // fail-closed by callers.
  if (isMissingTableError(error)) return { optedOut: false, error: null };
  if (error) return { optedOut: false, error: error.message };
  return { optedOut: data?.status === "opted_out", error: null };
}

