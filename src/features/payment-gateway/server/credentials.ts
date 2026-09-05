import "server-only";
import { serverEnv } from "@/core/config/server";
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

/** Where a set of gateway credentials came from — surfaced to callers so
 * the UI can say plainly that a payment is running against a developer test
 * key rather than the gym's real account. */
export type GatewayCredentialSource = "connected_account" | "test_env_fallback";

export type ResolvedGateway = {
  provider: "razorpay" | "phonepe";
  credentials: GatewayCredentials;
  source: GatewayCredentialSource;
};

/**
 * Reads a Razorpay key pair out of the environment — but only ever as a
 * local development convenience, and only for a Razorpay **test** key.
 *
 * This app is multi-tenant and every gym connects its own gateway account
 * (CLAUDE.md, "Decisions already made"): money goes straight to the gym,
 * MyFitDesk never holds it. A shared app-level key would silently route
 * every gym's takings into one account — a money-misrouting bug, not a
 * config shortcut — so both guards below are load-bearing:
 *   - never in production, whatever is set;
 *   - never a live key (`rzp_live_…`), even in development.
 * There is deliberately no way to turn either guard off.
 */
function testEnvGateway(): ResolvedGateway | null {
  if (process.env.NODE_ENV === "production") return null;

  const keyId = serverEnv.RAZORPAY_KEY_ID;
  const keySecret = serverEnv.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret || !keyId.startsWith("rzp_test_")) return null;

  return {
    provider: "razorpay",
    credentials: { keyId, keySecret, webhookSecret: serverEnv.RAZORPAY_WEBHOOK_SECRET ?? null },
    source: "test_env_fallback",
  };
}

type IntegrationRow = StoredCredentials & {
  provider: "razorpay" | "phonepe";
  status: "connected" | "disconnected" | "error";
};

/**
 * The gateway this organization should collect through, or null if it has
 * none. The org's own connected account always wins; the development test
 * key above is consulted only when there is no connected account at all, so
 * connecting a real one can never be quietly overridden by a stray env var.
 */
export function resolveOrgGateway(integration: IntegrationRow | null): ResolvedGateway | null {
  if (integration && integration.status === "connected") {
    try {
      return {
        provider: integration.provider,
        credentials: resolveGatewayCredentials(integration),
        source: "connected_account",
      };
    } catch {
      // Row says connected but the secrets are unreadable (rotated
      // SECRET_ENCRYPTION_KEY, half-written row). Fall through rather than
      // crashing — in development that lands on the test key, in
      // production on "no gateway", which is the honest answer.
    }
  }
  return testEnvGateway();
}

/** Whether the development test key is usable right now — lets a page
 * offer the checkout action locally without a gym having connected a real
 * account first. Always false in production. */
export function isTestGatewayAvailable(): boolean {
  return testEnvGateway() !== null;
}
