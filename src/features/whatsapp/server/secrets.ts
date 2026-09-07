import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

/** A client with no Database generic, for the pre-0046 fallback below —
 * the column it names is deliberately absent from database.types.ts. */
type UntypedClient = SupabaseClient;

export type WhatsAppSecretRow = { access_token_encrypted: string | null };

const EMPTY: WhatsAppSecretRow = { access_token_encrypted: null };

/**
 * Reads one organization's encrypted WhatsApp access token.
 *
 * It lives in `whatsapp_secrets` (migration 0046) rather than on
 * `whatsapp_integrations`, which is readable by owner-or-staff: RLS is
 * row-level, so before 0046 any staff token could read the ciphertext with
 * a plain `select=*` regardless of what the application chose to select
 * (audit finding M-14). Falls back to the pre-0046 column while the
 * migration has not been applied yet.
 */
export async function loadWhatsAppSecret(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<WhatsAppSecretRow> {
  const { data, error } = await supabase
    .from("whatsapp_secrets")
    .select("access_token_encrypted")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!error) return data ?? EMPTY;
  if (!isMissingTableError(error)) return EMPTY;

  const legacy = await (supabase as unknown as UntypedClient)
    .from("whatsapp_integrations")
    .select("access_token_encrypted")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (legacy.error) return EMPTY;
  return (legacy.data as WhatsAppSecretRow | null) ?? EMPTY;
}

/** Writes (or clears) the stored token. Nulls rather than a delete, so
 * disconnect stays one idempotent statement. */
export async function saveWhatsAppSecret(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  secret: WhatsAppSecretRow,
): Promise<string | null> {
  const { error } = await supabase
    .from("whatsapp_secrets")
    .upsert({ organization_id: organizationId, ...secret }, { onConflict: "organization_id" });
  if (!error) return null;
  if (isMissingTableError(error)) {
    const legacy = await (supabase as unknown as UntypedClient)
      .from("whatsapp_integrations")
      .update(secret)
      .eq("organization_id", organizationId);
    return legacy.error ? legacy.error.message : null;
  }
  return error.message;
}
