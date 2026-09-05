import "server-only";
import { decryptSecret } from "@/core/crypto/secret-box";
import type { GatewayCredentials } from "@/features/payment-gateway/provider";

type StoredCredentials = {
  key_id: string | null;
  key_secret_encrypted: string | null;
  webhook_secret_encrypted: string | null;
};

export function resolveGatewayCredentials(row: StoredCredentials): GatewayCredentials {
  if (!row.key_id || !row.key_secret_encrypted) {
    throw new Error("Payment gateway isn't connected.");
  }
  return {
    keyId: row.key_id,
    keySecret: decryptSecret(row.key_secret_encrypted),
    webhookSecret: row.webhook_secret_encrypted ? decryptSecret(row.webhook_secret_encrypted) : null,
  };
}

/** Where a set of gateway credentials came from. Only one source exists
 * for member payments — the gym's own connected account — but the field is
 * kept so a call site reads unambiguously about whose money it is handling. */
export type GatewayCredentialSource = "connected_account";

export type ResolvedGateway = {
  provider: "razorpay" | "phonepe";
  credentials: GatewayCredentials;
  source: GatewayCredentialSource;
};

type IntegrationRow = StoredCredentials & {
  provider: "razorpay" | "phonepe";
  status: "connected" | "disconnected" | "error";
};

/**
 * The gateway this organization collects MEMBER payments through, or null.
 *
 * Always the gym's own connected account. There is deliberately no env-var
 * fallback here: `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` are MyFitDesk's
 * OWN account, used to bill gym owners for their SaaS package (see
 * features/billing/server/platform-gateway.ts). Falling back to them here
 * would take a gym member's money into MyFitDesk's account — money
 * misrouting, not a dev convenience — so "no connected account" correctly
 * means no member checkout, in every environment.
 */
export function resolveOrgGateway(integration: IntegrationRow | null): ResolvedGateway | null {
  if (!integration || integration.status !== "connected") return null;
  try {
    return {
      provider: integration.provider,
      credentials: resolveGatewayCredentials(integration),
      source: "connected_account",
    };
  } catch {
    // Row says connected but the secrets are unreadable (a rotated
    // SECRET_ENCRYPTION_KEY, a half-written row). "No gateway" is the
    // honest answer; the Settings card surfaces the real problem.
    return null;
  }
}
