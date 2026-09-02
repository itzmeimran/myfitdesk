import "server-only";
import { serverEnv } from "@/core/config/server";
import { decryptSecret } from "@/core/crypto/secret-box";

type StoredCredentials = { access_token_encrypted: string | null };

/**
 * Resolves the access token to use for a Graph API call against a
 * connected gym's WABA. Prefers a single ISV-level System User token when
 * configured (Meta's recommended Tech Provider pattern — one long-lived
 * token covers every connected gym's WABA once it's added under
 * MyFitDesk's own Business through Embedded Signup, so there's no per-gym
 * token to refresh) and falls back to the gym's own stored, encrypted
 * token otherwise.
 */
export async function resolveSendCredentials(integration: StoredCredentials): Promise<{ accessToken: string }> {
  if (serverEnv.WHATSAPP_SYSTEM_USER_TOKEN) {
    return { accessToken: serverEnv.WHATSAPP_SYSTEM_USER_TOKEN };
  }
  if (!integration.access_token_encrypted) {
    throw new Error("WhatsApp isn't connected.");
  }
  return { accessToken: decryptSecret(integration.access_token_encrypted) };
}
