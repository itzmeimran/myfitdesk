import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";

export type PaymentGatewayIntegrationSummary = {
  provider: "razorpay" | "phonepe";
  status: "connected" | "disconnected" | "error";
  connectedAt: string | null;
  lastError: string | null;
} | null;

/** Deliberately selects only display-safe columns — key_secret_encrypted
 * and webhook_secret_encrypted never leave the server through this query.
 * Code that needs to call the gateway reads those columns itself, directly
 * (see actions.ts), and never returns them to a component. */
export async function getPaymentGatewayIntegrationSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<PaymentGatewayIntegrationSummary> {
  const { data, error } = await supabase
    .from("payment_gateway_integrations")
    .select("provider, status, connected_at, last_error")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    // migration 0009 may not be applied yet — degrade to "not connected"
    // rather than crashing the whole Settings/Payments page, same pattern
    // as every other optional integration in this app.
    if (isMissingTableError(error)) return null;
    throw new Error(`Failed to load the payment gateway integration: ${error.message}`);
  }
  if (!data) return null;

  return {
    provider: data.provider,
    status: data.status,
    connectedAt: data.connected_at,
    lastError: data.last_error,
  };
}
