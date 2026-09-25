import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { serverEnv } from "@/core/config/server";
import { loadWhatsAppSecret } from "@/features/whatsapp/server/secrets";
import { resolveSendCredentials } from "@/features/whatsapp/server/token";
import { MetaGraphError, subscribeAppToWaba } from "@/features/whatsapp/server/graph-client";
import { recordManagedWebhookSubscriptionOutcome } from "@/features/whatsapp/observability";

/**
 * "Which WhatsApp number does this org actually send from right now?" — the
 * single resolver both sending paths (messaging-service.ts's synchronous
 * "send now", queue.ts's retryable dispatch) call instead of each loading
 * `whatsapp_integrations` and deciding for itself, so the two can never
 * disagree about which sender an org resolves to.
 *
 * Two modes, per the spec's own diagram:
 *   - `own_waba`  — the gym connected its own WhatsApp Business Account via
 *     Embedded Signup (`whatsapp_integrations.status = 'connected'`). Always
 *     wins when present — this function never overwrites or bypasses an
 *     existing OWN_WABA configuration.
 *   - `managed`   — MyFitDesk's own WABA/phone number (env-configured, see
 *     src/core/config/server.ts — never hard-coded), used as the fallback
 *     for a gym that has not connected one. Still bills the org's own
 *     MyFitDesk credits (features/whatsapp/credits.ts) — nothing about
 *     credit accounting differs by sender mode.
 *
 * `none` means neither is available: no connected integration for this org,
 * and this deployment has no managed sender configured at all (both
 * `WHATSAPP_MANAGED_PHONE_NUMBER_ID` and a usable access token are
 * required). Every caller must treat `none` as "nothing can be sent right
 * now" and never fall through to attempting a call anyway.
 */
export type ResolvedWhatsAppSender =
  | { mode: "own_waba"; phoneNumberId: string; accessToken: string; wabaId?: string | null }
  | { mode: "managed"; phoneNumberId: string; accessToken: string; wabaId: string | null }
  | { mode: "none"; reason: string };

// Server-instance cache only. Meta's subscribed_apps endpoint is idempotent,
// so a cold start can safely confirm again while normal sends avoid adding a
// second Graph round trip every time.
const confirmedManagedWebhookSubscriptions = new Set<string>();
const managedWebhookSubscriptionChecks = new Map<string, Promise<void>>();

/**
 * `supabase` is optional purely so this function's existing signature keeps
 * working for any caller that genuinely has no client on hand — but every
 * real caller today (messaging-service.ts, queue.ts) does have one and
 * should pass it, or a subscription failure goes back to being invisible
 * outside Vercel's own function logs (migration 0082's whole point).
 */
export async function ensureManagedWebhookSubscription(
  sender: ResolvedWhatsAppSender,
  supabase?: SupabaseClient<Database>,
): Promise<void> {
  if (sender.mode !== "managed" || !sender.wabaId || confirmedManagedWebhookSubscriptions.has(sender.wabaId)) return;

  const wabaId = sender.wabaId;
  let check = managedWebhookSubscriptionChecks.get(wabaId);
  if (!check) {
    check = subscribeAppToWaba(wabaId, sender.accessToken)
      .then(async () => {
        confirmedManagedWebhookSubscriptions.add(wabaId);
        if (supabase) await recordManagedWebhookSubscriptionOutcome(supabase, { ok: true });
      })
      .catch(async (error: unknown) => {
        if (supabase) {
          const message =
            error instanceof MetaGraphError
              ? error.message
              : error instanceof Error
                ? error.message
                : "Couldn't confirm the WhatsApp webhook subscription.";
          await recordManagedWebhookSubscriptionOutcome(supabase, { ok: false, error: message });
        }
        throw error;
      })
      .finally(() => {
        managedWebhookSubscriptionChecks.delete(wabaId);
      });
    managedWebhookSubscriptionChecks.set(wabaId, check);
  }
  await check;
}

/** Pure env check — no DB, no network. Used both by resolveWhatsAppSender
 * and by UI/settings code that needs to know "is a managed sender even
 * possible on this deployment" without a database round trip. */
export function isManagedSenderConfigured(): boolean {
  const phoneNumberId = serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID;
  const accessToken = serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN ?? serverEnv.WHATSAPP_SYSTEM_USER_TOKEN;
  return Boolean(phoneNumberId && accessToken);
}

function managedSenderCredentials(): { phoneNumberId: string; accessToken: string; wabaId: string | null } | null {
  const phoneNumberId = serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID;
  const accessToken = serverEnv.WHATSAPP_MANAGED_ACCESS_TOKEN ?? serverEnv.WHATSAPP_SYSTEM_USER_TOKEN;
  if (!phoneNumberId || !accessToken) return null;
  return { phoneNumberId, accessToken, wabaId: serverEnv.WHATSAPP_MANAGED_WABA_ID ?? null };
}

export async function resolveWhatsAppSender(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<ResolvedWhatsAppSender> {
  const { data: integration, error } = await supabase
    .from("whatsapp_integrations")
    .select("status, phone_number_id, waba_id")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    return { mode: "none", reason: `Couldn't load the WhatsApp connection: ${error.message}` };
  }

  if (integration && integration.status === "connected" && integration.phone_number_id) {
    try {
      const secret = await loadWhatsAppSecret(supabase, organizationId);
      const { accessToken } = await resolveSendCredentials(secret);
      return {
        mode: "own_waba",
        phoneNumberId: integration.phone_number_id,
        accessToken,
        wabaId: integration.waba_id,
      };
    } catch (err) {
      // A row marked 'connected' with no actually-usable credential is a
      // corrupted state, not "no sender at all" — fall through to the
      // managed sender rather than throwing out of every caller (settings
      // pages, the cron, every send path) for one gym's broken row. The
      // caller still learns about it: 'own_waba' never silently succeeds
      // with a bad token, since this can never return that mode here.
      const message = err instanceof Error ? err.message : "Couldn't resolve WhatsApp credentials.";
      const managedFallback = managedSenderCredentials();
      if (managedFallback) {
        return { mode: "managed", ...managedFallback };
      }
      return { mode: "none", reason: `This gym's WhatsApp connection is misconfigured: ${message}` };
    }
  }

  const managed = managedSenderCredentials();
  if (managed) {
    return { mode: "managed", ...managed };
  }

  return {
    mode: "none",
    reason:
      "WhatsApp isn't connected for this gym, and MyFitDesk's own shared WhatsApp number isn't configured on this deployment.",
  };
}
