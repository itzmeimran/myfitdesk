"use client";

import { NavTabs } from "@/components/Tabs";
import { useNavigationPending } from "@/components/NavigationPending";
import { WHATSAPP_TABS, resolveWhatsAppTab, type WhatsAppTabId } from "../tab-nav";

/**
 * The module's owner-facing tab bar — full width, every cell an equal-width centered
 * column, dark strip + gold underline. Renders through the shared `NavTabs`
 * (`@/components/Tabs`), the same primitive Financial Reports' `ReportTabs`
 * uses, so the two "switch screens" bars in this app can't visually drift
 * apart again.
 *
 * This module has one flat level, so switching tabs always lands on a clean
 * `?tab=<id>` — any tab-specific filters (Message History's `?status=`,
 * etc.) reset on switch, which is the right default when the destination is
 * a genuinely different view, not a hand-off between filters of the same one.
 */
export function WhatsAppTabs({ activeTab }: { activeTab: WhatsAppTabId }) {
  const { pendingHref } = useNavigationPending();

  let pendingTab: WhatsAppTabId | null = null;
  if (pendingHref) {
    const [path, query = ""] = pendingHref.split("?");
    if (path === "/dashboard/whatsapp") {
      pendingTab = resolveWhatsAppTab(new URLSearchParams(query).get("tab"));
    }
  }

  return (
    // Negative margins cancel the page container's own padding (px-4 py-6 /
    // md:px-8 md:py-9) on every breakpoint, not just md+, so the strip
    // reaches the page's edges — and its own edges, since it's the first
    // element in the page — at any width, not only on desktop.
    <NavTabs
      ariaLabel="WhatsApp sections"
      singleLine
      className="-mx-4 -mt-6 md:-mx-8 md:-mt-9"
      tabs={WHATSAPP_TABS.map((tab) => ({
        id: tab.id,
        label: tab.label,
        href: `/dashboard/whatsapp?tab=${tab.id}`,
        active: tab.id === activeTab,
        pending: pendingTab !== null && tab.id === pendingTab,
      }))}
    />
  );
}
