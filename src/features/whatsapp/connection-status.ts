import type { WhatsAppIntegrationSummary } from "./queries";
import type { ResolvedWhatsAppSender } from "./server/sender-resolution";

export type WhatsAppConnectionMode = "own_waba" | "managed" | "none";

export type WhatsAppConnectionStatus = {
  /** Whether a message can actually be sent right now. This is the number
   * every "is WhatsApp connected" surface in the app must use —
   * `integration.status === "connected"` alone only ever answers "has this
   * gym linked its own WhatsApp Business number", and says nothing about
   * MyFitDesk's own managed sender, which `resolveWhatsAppSender` already
   * falls back to for a gym that hasn't. A gym that bought credits and
   * sends through the managed number was showing as "Not connected"
   * everywhere outside the WhatsApp module's own Overview tab because of
   * exactly this gap — see that bug's own fix commit. */
  canSend: boolean;
  mode: WhatsAppConnectionMode;
  label: string;
  detail: string;
};

export const WHATSAPP_TOKEN_EXPIRY_WARNING_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type WhatsAppTokenExpiryState =
  | { status: "unknown" | "healthy"; daysRemaining: null }
  | { status: "warning"; daysRemaining: number }
  | { status: "expired"; daysRemaining: 0 };

/** Pure owner-facing expiry judgement. A missing/invalid date is unknown, not
 * an invented failure: some Meta token types do not report an expiry. */
export function resolveWhatsAppTokenExpiry(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): WhatsAppTokenExpiryState {
  if (!expiresAt) return { status: "unknown", daysRemaining: null };
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires)) return { status: "unknown", daysRemaining: null };
  const remaining = expires - now.getTime();
  if (remaining <= 0) return { status: "expired", daysRemaining: 0 };
  const daysRemaining = Math.ceil(remaining / DAY_MS);
  return daysRemaining <= WHATSAPP_TOKEN_EXPIRY_WARNING_DAYS
    ? { status: "warning", daysRemaining }
    : { status: "healthy", daysRemaining: null };
}

/**
 * Turns an integration row + a resolved sender into one plain-language
 * status, shared by every surface that shows "is WhatsApp connected" —
 * Settings' compact card, Overview's credits card and alert strip, and the
 * WhatsApp module's own Overview tab (`computeHealthRows`' "Connection" row
 * mirrors this exact three-way split, deliberately kept in step with it
 * rather than merged into one call — health reporting there also wants the
 * `sender.mode === "none"` reason string `resolveWhatsAppSender` returns,
 * which this simpler status does not carry).
 */
export function resolveWhatsAppConnectionStatus(
  integration: WhatsAppIntegrationSummary,
  sender: ResolvedWhatsAppSender,
  now: Date = new Date(),
): WhatsAppConnectionStatus {
  if (sender.mode === "own_waba") {
    const token = resolveWhatsAppTokenExpiry(integration?.tokenExpiresAt, now);
    if (token.status === "expired") {
      return {
        canSend: false,
        mode: "own_waba",
        label: "Reconnect needed",
        detail: "WhatsApp access has expired. Reconnect your business account to resume sending.",
      };
    }
    if (token.status === "warning") {
      return {
        canSend: true,
        mode: "own_waba",
        label: "Expires soon",
        detail: `Reconnect within ${token.daysRemaining} day${token.daysRemaining === 1 ? "" : "s"} to keep messages sending.`,
      };
    }
    return {
      canSend: true,
      mode: "own_waba",
      label: "Connected",
      detail: integration?.businessName
        ? `Your own WhatsApp Business number · ${integration.businessName}`
        : "Your own WhatsApp Business number.",
    };
  }

  if (sender.mode === "managed") {
    return {
      canSend: true,
      mode: "managed",
      label: "Connected",
      detail: "MyFitDesk sends on your gym's behalf, billed against your own credits.",
    };
  }

  if (integration?.status === "error") {
    return {
      canSend: false,
      mode: "none",
      label: "Connection error",
      detail: integration.lastError ?? "This gym's WhatsApp connection needs attention.",
    };
  }

  return {
    canSend: false,
    mode: "none",
    label: "Not connected",
    detail: "WhatsApp sending isn't set up for this deployment yet.",
  };
}
