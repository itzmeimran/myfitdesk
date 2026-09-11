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
    <div className="border-b border-line">
      <nav className="flex gap-5 overflow-x-auto" aria-label="Reports in this category">
        {tabs.map((tab) => {
          const underlined = pendingIsHere ? tab.id === pendingReportId : tab.active;
          const loading = pendingIsHere && tab.id === pendingReportId && !tab.active;
          return (
            <PendingLink
              key={tab.id}
              href={tab.href}
              scroll={false}
              aria-current={tab.active ? "page" : undefined}
              className={`flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pb-3 text-[13px] ${
                underlined ? "border-ink font-bold text-ink" : "border-transparent text-mute hover:text-ink"
              }`}
            >
              {tab.name}
              {/* Fixed-width slot so the tab doesn't grow when the spinner appears. */}
              <span className="inline-flex w-3 justify-center" aria-hidden>
                {loading ? <SpinnerIcon size={12} className="animate-spin" /> : null}
              </span>
            </PendingLink>
          );
        })}
      </nav>
    </div>
  );
}
