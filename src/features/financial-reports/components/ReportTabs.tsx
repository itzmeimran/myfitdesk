"use client";

import { PendingLink, useNavigationPending } from "@/components/NavigationPending";
import { SpinnerIcon } from "@/core/ui/icons";
import { findCategory, resolveReport } from "../catalog";

/**
 * The row of reports within the active category.
 *
 * The underline moves to the clicked tab immediately and it gains a spinner,
 * while `ReportPendingContent` swaps the body for a skeleton — so a click is
 * acknowledged the moment it happens instead of when the server answers.
 * These are still real links (via PendingLink), so cmd/ctrl-click opens a
 * report in a new tab as before.
 */
export function ReportTabs({
  tabs,
}: {
  tabs: { id: string; name: string; href: string; active: boolean }[];
}) {
  const { pendingHref } = useNavigationPending();

  let pendingReportId: string | null = null;
  if (pendingHref) {
    const [path, query = ""] = pendingHref.split("?");
    if (path === "/dashboard/reports") {
      const params = new URLSearchParams(query);
      pendingReportId = resolveReport(findCategory(params.get("cat")), params.get("report")).id;
    }
  }

  // Only switch the underline when the pending report is one of these tabs;
  // a sidebar click into another category leaves this row as it is.
  const pendingIsHere = pendingReportId !== null && tabs.some((t) => t.id === pendingReportId);

  return (
    // Full-bleed dark bar sitting flush under the dashboard header: the
    // negative margins cancel the page container's own padding (px-4 py-5 /
    // md:px-8 md:py-8) so the strip reaches the same edges the header does,
    // with no paper gap above it. The active report is a raised block with a
    // gold rule along its full bottom edge, matching the reference nav.
    //
    // Left-aligned, not centered: a category can hold 5 reports with long
    // names (e.g. "Refunds & Adjustments"), which overflow a phone-width
    // screen. `justify-center` on an overflowing flex row clips its start —
    // scrollLeft can't go negative — so the first tab or two became
    // permanently unreachable on mobile. Left-aligned + overflow-x-auto is
    // the standard scrollable-tab-strip shape and has no such dead zone.
    <nav
      className="flex items-center overflow-x-auto bg-ink px-4 md:-mx-12 md:-mt-8 md:px-8"
      aria-label="Reports in this category"
    >
      {tabs.map((tab) => {
        const underlined = pendingIsHere ? tab.id === pendingReportId : tab.active;
        const loading = pendingIsHere && tab.id === pendingReportId && !tab.active;
        return (
          <PendingLink
            key={tab.id}
            href={tab.href}
            scroll={false}
            aria-current={tab.active ? "page" : undefined}
            className={`flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap border-b-[4px] px-4 py-4 text-[15px] font-bold ${
              underlined
                ? "border-hi bg-inkline/50 text-paper"
                : "border-transparent text-mute3 hover:text-paper"
            }`}
          >
            {tab.name}
            {/* Fixed-width slot so the tab doesn't grow when the spinner appears. */}
            <span className="inline-flex w-3 justify-center" aria-hidden>
              {loading ? <SpinnerIcon size={12} className="animate-spin text-paper" /> : null}
            </span>
          </PendingLink>
        );
      })}
    </nav>
  );
}
