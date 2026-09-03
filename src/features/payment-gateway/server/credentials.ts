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
