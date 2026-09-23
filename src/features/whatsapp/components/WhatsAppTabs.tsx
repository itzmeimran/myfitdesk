"use client";

import { PendingLink, useNavigationPending } from "@/components/NavigationPending";
import { SpinnerIcon } from "@/core/ui/icons";
import { WHATSAPP_TABS, resolveWhatsAppTab, type WhatsAppTabId } from "../tab-nav";

/**
 * The module's 5-tab bar — same dark full-bleed strip + gold underline +
 * fixed-width spinner slot as Financial Reports' ReportTabs
 * (financial-reports/components/ReportTabs.tsx), the app's one existing
 * precedent for this pattern, copied deliberately rather than inventing a
 * second tab visual language.
 *
 * Unlike ReportTabs (report ↔ category, two URL params), this module has one
 * flat level, so switching tabs always lands on a clean `?tab=<id>` — any
 * tab-specific filters (Message History's `?status=`, etc.) reset on switch,
 * which is the right default when the destination is a genuinely different
 * view, not a hand-off between filters of the same one.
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
    <nav
      className="sticky top-0 z-10 flex w-full items-center overflow-x-auto bg-ink px-4 md:-mx-12 md:-mt-8 md:px-8"
      aria-label="WhatsApp sections"
    >
      {WHATSAPP_TABS.map((tab) => {
        const isActive = tab.id === activeTab;
        const underlined = pendingTab ? tab.id === pendingTab : isActive;
        const loading = pendingTab !== null && tab.id === pendingTab && tab.id !== activeTab;
        return (
          <PendingLink
            key={tab.id}
            href={`/dashboard/whatsapp?tab=${tab.id}`}
            scroll={false}
            aria-current={isActive ? "page" : undefined}
            className={`flex flex-shrink-0 items-center gap-1 whitespace-nowrap border-b-[3px] px-3 py-2.5 text-[11.5px] font-bold md:gap-1.5 md:border-b-[4px] md:px-4 md:py-4 md:text-[15px] ${
              underlined ? "border-hi bg-inkline/50 text-paper" : "border-transparent text-mute3 hover:text-paper"
            }`}
          >
            {tab.label}
            <span className="inline-flex w-3 justify-center" aria-hidden>
              {loading ? <SpinnerIcon size={12} className="animate-spin text-paper" /> : null}
            </span>
          </PendingLink>
        );
      })}
    </nav>
  );
}
