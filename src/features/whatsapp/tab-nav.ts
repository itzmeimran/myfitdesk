/**
 * The 5 top-level sections of the WhatsApp module (module redesign — this
 * file plus WhatsAppTabs.tsx replace the previous single long-scroll page).
 * Plain data, not "use client" — this project has a documented gotcha where
 * a non-component value export from a "use client" file breaks when a
 * Server Component imports it (see CLAUDE.md's "Runtime bugs found by
 * browser-testing" #1), so this registry stays a plain module exactly like
 * financial-reports/catalog.ts.
 */
export type WhatsAppTabId = "overview" | "history" | "automations" | "templates" | "bulk";

export const WHATSAPP_TABS: { id: WhatsAppTabId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "history", label: "Message History" },
  { id: "automations", label: "Automations" },
  { id: "templates", label: "Templates" },
  { id: "bulk", label: "Bulk Messages" },
];

const VALID_IDS = new Set(WHATSAPP_TABS.map((t) => t.id));

/** A hand-edited or stale `?tab=` degrades to Overview instead of a blank
 * page — same "always resolve to something sensible" rule
 * financial-reports/catalog.ts's findCategory/resolveReport already follow. */
export function resolveWhatsAppTab(raw: string | undefined | null): WhatsAppTabId {
  return raw && VALID_IDS.has(raw as WhatsAppTabId) ? (raw as WhatsAppTabId) : "overview";
}
