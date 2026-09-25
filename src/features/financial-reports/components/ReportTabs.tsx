"use client";

import { NavTabs } from "@/components/Tabs";
import { useNavigationPending } from "@/components/NavigationPending";
import { findCategory, resolveReport } from "../catalog";

/**
 * The row of reports within the active category — full width, every cell an
 * equal-width centered column, matching WhatsApp's own 5-tab bar. Renders
 * through the shared `NavTabs` (`@/components/Tabs`), so the two "switch
 * screens" bars in this app can't visually drift apart again. A category
 * holds at most 5 reports (see catalog.ts), the same count WhatsApp's fixed
 * row already proves holds up at phone width via `NavTabs`' own two-line
 * wrap — no horizontal scroll needed.
 *
 * The underline moves to the clicked tab immediately and it gains a spinner,
 * while `ReportPendingContent` swaps the body for a skeleton — so a click is
 * acknowledged the moment it happens instead of when the server answers.
 * These are still real links (via PendingLink inside NavTabs), so
 * cmd/ctrl-click opens a report in a new tab as before.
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
    // Full-bleed dark bar sitting flush under the dashboard header. This
    // component's parent (the `items-center` wrapper in `page.tsx`) carries
    // no padding of its own, so — unlike WhatsAppTabs, whose parent DOES
    // pad itself and needs an equal-and-opposite negative margin — no
    // breakout margin is needed here at all: NavTabs' own `width: auto`
    // already fills exactly that parent's content width. Adding one back
    // (as an old `md:-mx-12` once did here) pulls the bar past that edge on
    // the left only, since a margin moves a box's position but a `width:
    // auto` box's own size already fills the available space regardless —
    // see NavTabs' own comment on why margin and padding can't both apply
    // to the same edge without reintroducing that asymmetry.
    //
    // `-mt-5 md:-mt-8` cancels the page container's own top padding (py-5 /
    // md:py-8 — see page.tsx) so the strip sits flush under the header with
    // no paper gap above it.
    //
    // `sticky top-0` (set inside NavTabs) pins the bar to the top of the
    // dashboard's own scroll container (`main` in dashboard/layout.tsx — the
    // header itself sits outside `main` and never scrolls) so the tab row
    // stays put while the report body scrolls underneath it, instead of
    // scrolling away with the page.
    //
    // Rendered as a direct sibling of the report body (see the caller's own
    // comment on why), not wrapped in its own one-child container — a sticky
    // element's containing block is its immediate parent's content box, and
    // wrapping it alone would give that wrapper a height equal to the tab
    // bar's own height, leaving the sticky element no room to stay stuck.
    <NavTabs
      ariaLabel="Reports in this category"
      className="-mt-5 md:-mt-8"
      tabs={tabs.map((tab) => ({
        id: tab.id,
        label: tab.name,
        href: tab.href,
        active: tab.active,
        pending: pendingIsHere && tab.id === pendingReportId,
      }))}
    />
  );
}
