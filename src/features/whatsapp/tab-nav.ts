/**
 * The top-level sections of the WhatsApp module (module redesign — this
 * file plus WhatsAppTabs.tsx replace the previous single long-scroll page).
 * Plain data, not "use client" — this project has a documented gotcha where
 * a non-component value export from a "use client" file breaks when a
 * Server Component imports it (see CLAUDE.md's "Runtime bugs found by
 * browser-testing" #1), so this registry stays a plain module exactly like
 * financial-reports/catalog.ts.
 */
export type WhatsAppTabId = "overview" | "history" | "automations" | "templates" | "bulk";

const WHATSAPP_TAB_CATALOG: { id: WhatsAppTabId; label: string; visible: boolean }[] = [
  { id: "overview", label: "Overview", visible: true },
  { id: "history", label: "History", visible: true },
  { id: "automations", label: "Automations", visible: true },
  // Meta's raw template catalogue is an implementation/support concern, not
  // an owner task. Keep the complete tab in place so it can be restored by
  // changing this one flag if owners need direct access later.
  { id: "templates", label: "Templates", visible: false },
  { id: "bulk", label: "Broadcast", visible: true },
];

export const WHATSAPP_TABS: { id: WhatsAppTabId; label: string }[] = WHATSAPP_TAB_CATALOG
  .filter((tab) => tab.visible)
  .map(({ id, label }) => ({ id, label }));

const VISIBLE_IDS = new Set(WHATSAPP_TABS.map((tab) => tab.id));

/** A hand-edited or stale `?tab=` degrades to Overview instead of a blank
 * page. Hidden tabs follow the same rule, so a saved Templates URL cannot
 * expose a section that is absent from navigation. This follows the
 * "always resolve to something sensible" rule
 * financial-reports/catalog.ts's findCategory/resolveReport already follow. */
export function resolveWhatsAppTab(raw: string | undefined | null): WhatsAppTabId {
  return raw && VISIBLE_IDS.has(raw as WhatsAppTabId) ? (raw as WhatsAppTabId) : "overview";
}
