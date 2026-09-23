import type { AutoNotificationState, AutoNotificationBlockedReason } from "./auto-notifications";

export type StatusTone = "ok" | "warn" | "bad" | "unknown";

/**
 * The Overview tab's "Automation status" card and the Automations tab's
 * per-flow cards both need the same Active/Paused/No Credits/Error label for
 * the same underlying `resolveAutoNotificationState` result — one function so
 * the two screens can't describe the same state two different ways.
 */
export function automationStatusLabel(state: AutoNotificationState): { label: string; tone: StatusTone; detail: string } {
  if (state.enabled) {
    return {
      label: "Automation Active",
      tone: "ok",
      detail: `${state.creditBalance.toLocaleString("en-IN")} credits available.`,
    };
  }
  return blockedReasonLabel(state.reason);
}

function blockedReasonLabel(reason: AutoNotificationBlockedReason): { label: string; tone: StatusTone; detail: string } {
  switch (reason) {
    case "no_credits":
      return {
        label: "Automation Paused",
        tone: "bad",
        detail: "Recharge credits to continue automatic notifications.",
      };
    case "disabled":
      return {
        label: "Automation Paused",
        tone: "warn",
        detail: 'Turn on "Send WhatsApp automatically" to resume.',
      };
    case "not_connected":
      return {
        label: "Automation Paused",
        tone: "warn",
        detail: "WhatsApp isn't connected for your gym yet.",
      };
    case "unavailable":
    default:
      return {
        label: "Automation Error",
        tone: "bad",
        detail: "WhatsApp automation couldn't be checked right now.",
      };
  }
}

export const STATUS_TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-[#0a8a6f]",
  warn: "text-[#c98a12]",
  bad: "text-accent",
  unknown: "text-mute",
};

export const STATUS_DOT_CLASS: Record<StatusTone, string> = {
  ok: "bg-[#0a8a6f]",
  warn: "bg-[#c98a12]",
  bad: "bg-accent",
  unknown: "bg-mute3",
};
