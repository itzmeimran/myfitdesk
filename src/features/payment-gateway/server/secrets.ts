import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

/** A client with no Database generic, for the pre-0046 fallback below —
 * the columns it names are deliberately absent from database.types.ts. */
type UntypedClient = SupabaseClient;

export type GatewaySecretRow = {
  key_secret_encrypted: string | null;
  webhook_secret_encrypted: string | null;
};

const EMPTY: GatewaySecretRow = { key_secret_encrypted: null, webhook_secret_encrypted: null };

/**
 * Reads one organization's encrypted gateway secrets.
 *
 * They live in `payment_gateway_secrets` (migration 0046) rather than on
 * `payment_gateway_integrations` itself because that table is readable by
 * owner-or-staff and RLS is row-level: "can read the row" meant "can read
 * the ciphertext" for every staff member with a token, whatever the
 * application code chose to select (audit finding M-14). The side table's
 * only policy is owner-only.
 *
 * Falls back to the pre-0046 columns while the migration has not been
 * applied yet, so this is correct on either side of the rollout — the code
 * ships to Vercel on push and the migration is applied by hand afterwards,
 * so that window is real, not hypothetical.
 */
export async function loadGatewaySecrets(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<GatewaySecretRow> {
  const { data, error } = await supabase
    .from("payment_gateway_secrets")
    .select("key_secret_encrypted, webhook_secret_encrypted")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!error) return data ?? EMPTY;
  if (!isMissingTableError(error)) {
    throw new Error(`Couldn't read the gateway credentials: ${error.message}`);
  }

  // Untyped on purpose: these two columns no longer exist in
  // database.types.ts, which is the point — this branch only runs on a
  // deployment where the database still has them.
  const legacy = await (supabase as unknown as UntypedClient)
    .from("payment_gateway_integrations")
    .select("key_secret_encrypted, webhook_secret_encrypted")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (legacy.error) return EMPTY;
  return (legacy.data as GatewaySecretRow | null) ?? EMPTY;
}

/**
 * Writes (or clears) one organization's encrypted gateway secrets.
 * Clearing passes nulls rather than deleting the row so the disconnect
 * path is a single idempotent statement, matching how disconnect already
 * nulls `key_id` on the integration row.
 */
export async function saveGatewaySecrets(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  secrets: GatewaySecretRow,
): Promise<string | null> {
  const { error } = await supabase.from("payment_gateway_secrets").upsert(
    {
      organization_id: organizationId,
      key_secret_encrypted: secrets.key_secret_encrypted,
      webhook_secret_encrypted: secrets.webhook_secret_encrypted,
    },
    { onConflict: "organization_id" },
  );
  if (!error) return null;
  if (isMissingTableError(error)) {
    // Pre-0046 deployment: keep writing where the reader will look.
    const legacy = await (supabase as unknown as UntypedClient)
      .from("payment_gateway_integrations")
      .update(secrets)
      .eq("organization_id", organizationId);
    return legacy.error ? legacy.error.message : null;
  }
  return error.message;
}
