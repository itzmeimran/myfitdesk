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
): WhatsAppConnectionStatus {
  if (sender.mode === "own_waba") {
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
