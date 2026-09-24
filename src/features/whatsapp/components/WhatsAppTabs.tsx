"use client";

import { PendingLink, useNavigationPending } from "@/components/NavigationPending";
import { SpinnerIcon } from "@/core/ui/icons";
import { WHATSAPP_TABS, resolveWhatsAppTab, type WhatsAppTabId } from "../tab-nav";

/**
 * The module's 5-tab bar — dark full-bleed strip + gold underline, same
 * visual language as Financial Reports' ReportTabs
 * (financial-reports/components/ReportTabs.tsx), the app's one existing
 * precedent for this pattern.
 *
 * Deliberately NOT a copy of ReportTabs' left-aligned/overflow-x-auto/
 * flex-shrink-0 layout: that shape exists there specifically because a
 * report category can hold a variable, sometimes-long set of tabs that can
 * overflow a phone screen (its own comment explains the scrollLeft dead
 * zone that centering would create). This module is a fixed, known set of 5
 * short labels — it sits at the very top of the screen, above the page
 * header, spans the full page width edge-to-edge, and each tab is an equal
 * `1/5`-width cell with its label centered, matching the equal-width
 * centered-cell pattern the bottom tab bar (`dashboard-chrome.tsx`,
 * `grid-cols-5`) already establishes elsewhere in this app for a fixed
 * 5-item row.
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
    // Negative margins cancel the page container's own padding (px-4 py-6 /
    // md:px-8 md:py-9) on every breakpoint, not just md+, so the strip
    // reaches the page's edges — and its own edges, since it's the first
    // element in the page — at any width, not only on desktop.
    <nav
      className="sticky top-0 z-10 grid w-full grid-cols-5 bg-ink -mx-4 -mt-6 md:-mx-8 md:-mt-9"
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
            className={`flex min-w-0 flex-col items-center justify-center gap-1 border-b-[3px] px-1 py-2.5 text-center text-[10px] leading-tight font-bold md:flex-row md:gap-1.5 md:border-b-[4px] md:px-2 md:py-4 md:text-[14px] ${
              underlined ? "border-hi bg-inkline/50 text-paper" : "border-transparent text-mute3 hover:text-paper"
            }`}
          >
            <span className="line-clamp-2 md:line-clamp-1">{tab.label}</span>
            <span className="inline-flex w-3 justify-center" aria-hidden>
              {loading ? <SpinnerIcon size={12} className="animate-spin text-paper" /> : null}
            </span>
          </PendingLink>
        );
      })}
    </nav>
  );
}
