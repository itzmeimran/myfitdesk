/**
 * Which architecture sends a gym's WhatsApp messages. Two modes exist in
 * this codebase today:
 *
 *   "myfitdesk" — MyFitDesk sends on the gym's behalf. This is the only
 *   mode currently exposed anywhere in the UI.
 *
 *   "gym_owned" — each gym connects and manages its own WhatsApp Business
 *   number via Meta's Embedded Signup (WhatsAppConnectButton.tsx,
 *   connectWhatsAppAccount in actions.ts, WhatsAppConnectedActions.tsx —
 *   all still fully built and untouched). Explicitly not ready to offer to
 *   gym owners yet, so it is hidden from every screen rather than deleted:
 *   nothing in this file, or in the Embedded Signup code it gates, was
 *   removed — flip this constant (and re-add the hidden UI it guards) once
 *   that flow is ready to ship, rather than rebuilding it from scratch.
 *
 * Deliberately a hardcoded constant, not a database column or an env var —
 * there is no per-gym choice to make yet ("do not allow users to switch
 * modes yet"), so there is nothing for a column to store.
 */
export const WHATSAPP_SENDER_MODE = "myfitdesk" as const;

export const WHATSAPP_SENDER_MODE_LABEL: Record<typeof WHATSAPP_SENDER_MODE, string> = {
  myfitdesk: "MyFitDesk",
};
