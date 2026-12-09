"use client";

import { UnreadIndicator } from "@/features/notifications/components/UnreadIndicator";
import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { PendingLink, useNavigationPending } from "@/components/NavigationPending";
import { ChevronIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { useReportCategoryBadges } from "@/features/financial-reports/components/ReportBadgesProvider";
import { isNavHrefActive, navItemsForRole, withBranchParam, type NavChild, type NavItem } from "./nav-items";

/**
 * The dashboard's navigation list — flat links plus expandable groups —
 * shared by `DashboardSidebar` (md+ rail) and `DashboardChrome` (phone
 * drawer), so the two can never disagree about grouping, active state or
 * loading feedback. Only row height and "close the drawer on navigate"
 * differ between them, both passed in.
 *
 * Every link goes through `PendingLink`, so a click immediately shows a
 * spinner on the row it came from (and the shared progress bar at the top),
 * rather than sitting inert until the next page arrives.
 */
export function NavList({
  role,
  unreadNotifications,
  rowMinHeightClass,
  onNavigate,
  compact = false,
}: {
  role: string;
  unreadNotifications: number;
  rowMinHeightClass: string;
  onNavigate?: () => void;
  /** True only for the md+ sidebar rail (never the phone drawer, which
   * always has full width to work with). Collapses every label to a
   * tooltip-only icon between `md` and `lg` — the tablet range the sidebar
   * itself narrows to — and shows it again from `lg` up. Pure CSS
   * (`hidden lg:inline`), so this never fights the phone drawer's own width:
   * below `md` none of these classes are active at all. */
  compact?: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const branch = searchParams.get("branch");
  const { pendingHref } = useNavigationPending();
  const pendingTarget = pendingHref ? parseHref(pendingHref) : null;
  const reportBadges = useReportCategoryBadges();

  const isPendingFor = (href: string, isDefault?: boolean) =>
    pendingTarget !== null && isNavHrefActive(href, pendingTarget.pathname, pendingTarget.params, isDefault);

  // Below `lg` (but only when `compact` is set — the sidebar rail, never the
  // phone drawer) the label collapses to nothing and the row centers its
  // icon/badge instead of left-aligning them against empty space. `title`
  // gives every row a native tooltip regardless of width — free, accessible,
  // and exactly what a icon-only control needs (section 1's own ask).
  const labelClass = compact ? "hidden flex-1 truncate lg:inline" : "flex-1 truncate";
  const rowJustify = compact ? "justify-center lg:justify-start" : "";

  const items = navItemsForRole(role);
  const activeGroupKey =
    items.find(
      (item) =>
        item.children && item.children.some((c) => isNavHrefActive(c.href, pathname, searchParams, c.isDefault)),
    )?.key ?? null;

  // Exactly one group open at a time: holding a single key (not a per-group
  // boolean) makes mutual exclusion automatic — expanding one group is the
  // same act as collapsing whichever other one held that key before. Same
  // adjust-during-render idiom `PeriodSelector` uses: auto-opens (and so
  // auto-closes any previously-open sibling) the moment a different group
  // becomes the active one, but a manual toggle afterwards sticks until
  // navigation changes which group is active again.
  const [expandedKey, setExpandedKey] = useState<string | null>(activeGroupKey);
  const [trackedActiveGroupKey, setTrackedActiveGroupKey] = useState(activeGroupKey);
  if (activeGroupKey !== trackedActiveGroupKey) {
    setTrackedActiveGroupKey(activeGroupKey);
    if (activeGroupKey) setExpandedKey(activeGroupKey);
  }

  return (
    <>
      {items.map((item) =>
        item.children ? (
          <NavGroup
            key={item.key}
            item={item as NavItem & { children: NavChild[] }}
            pathname={pathname}
            searchParams={searchParams}
            branch={branch}
            rowMinHeightClass={rowMinHeightClass}
            isPendingFor={isPendingFor}
            onNavigate={onNavigate}
            reportBadges={reportBadges}
            compact={compact}
            labelClass={labelClass}
            rowJustify={rowJustify}
            expanded={expandedKey === item.key}
            onToggle={() => setExpandedKey((prev) => (prev === item.key ? null : item.key))}
          />
        ) : (
          <PendingLink
            key={item.key}
            href={withBranchParam(item.href as string, branch)}
            onClick={onNavigate}
            title={item.label}
            aria-label={item.href === "/dashboard/notifications" && unreadNotifications > 0 ? `Notifications, ${unreadNotifications} unread` : item.label}
            className={`relative flex ${rowMinHeightClass} items-center gap-3.5 border-l-2 px-3 text-[14px] ${rowJustify} ${
              isNavHrefActive(item.href as string, pathname, searchParams)
                ? "border-hi bg-[#302620] font-bold text-paper"
                : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
            }`}
          >
            <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
            <span className={labelClass}>{item.label}</span>
            {isPendingFor(item.href as string) ? (
              <SpinnerIcon size={13} className="flex-shrink-0 animate-spin text-mute3" aria-hidden />
            ) : item.href === "/dashboard/notifications" && unreadNotifications > 0 ? (
              <UnreadIndicator className={compact ? "absolute top-1 right-1 lg:static lg:ml-auto" : "ml-auto"} />
            ) : null}
          </PendingLink>
        ),
      )}
    </>
  );
}

/** Deliberately smaller and less saturated than a full accent block — the
 * counts stay legible but no longer compete with the tile numbers and money
 * figures they sit beside (section 2: reduce dominance, keep it readable,
 * keep the theme colour). Shared by every badge in this file so they can't
 * drift to different sizes from each other. */
const BADGE_CLASS =
  "flex h-[14px] min-w-[14px] flex-shrink-0 items-center justify-center bg-accent/85 px-1 text-[8px] font-bold text-paper";

/** Sidebar audit (2026-09-24): the Financials group's own pill used to show
 * its live child-sum as a number (e.g. "9+"), which read as an unread count
 * competing with Notifications' actual one. It's now a plain accent dot —
 * "there's new activity, open it to see what" — so a numeric badge stays
 * reserved for a real count of unseen items (Notifications). Sized to sit
 * quietly in the same slot the pill used to occupy. */
const GROUP_ACTIVITY_DOT_CLASS = "block h-[7px] w-[7px] flex-shrink-0 rounded-full bg-accent";

function NavGroup({
  item,
  pathname,
  searchParams,
  branch,
  rowMinHeightClass,
  isPendingFor,
  onNavigate,
  reportBadges,
  compact,
  labelClass,
  rowJustify,
  expanded,
  onToggle,
}: {
  item: NavItem & { children: NavChild[] };
  pathname: string;
  searchParams: { get(name: string): string | null };
  branch: string | null;
  rowMinHeightClass: string;
  isPendingFor: (href: string, isDefault?: boolean) => boolean;
  onNavigate?: () => void;
  reportBadges: ReturnType<typeof useReportCategoryBadges>;
  compact: boolean;
  labelClass: string;
  rowJustify: string;
  /** Whether this specific group is the one open right now — owned by
   * `NavList`, not this component, so opening one group can close another
   * (see NavList's own `expandedKey` comment). */
  expanded: boolean;
  onToggle: () => void;
}) {
  const active = item.children.some((c) => isNavHrefActive(c.href, pathname, searchParams, c.isDefault));

  // Financial Reports' pill is the sum of its own children's live
  // "unseen activity" counts (ReportBadgesProvider) rather than the fixed
  // report-type total this used to carry — see nav-items.ts's own comment
  // on `liveBadgeFromChildren`.
  const liveBadge = item.liveBadgeFromChildren
    ? item.children.reduce((sum, c) => sum + (c.reportCategoryId ? reportBadges[c.reportCategoryId] ?? 0 : 0), 0)
    : item.badge;

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        title={item.label}
        aria-label={item.label}
        className={`flex ${rowMinHeightClass} w-full items-center gap-3.5 border-l-2 border-transparent px-3 text-[14px] ${rowJustify} ${
          // Sidebar audit: a parent group (People/Operations/Financials/
          // Administration) reads as slightly heavier than its own children
          // even at rest — one font-weight step up, and a touch brighter than
          // the children's `text-mute3` — without matching the active state's
          // full weight/border. Kept to a single font-weight utility at a
          // time (never `font-semibold` and `font-bold` together), since
          // Tailwind resolves same-property utility conflicts by its own
          // generated CSS order, not by class-string order.
          active ? "font-bold text-paper" : "font-semibold text-paper/70 hover:bg-[#302620] hover:text-paper"
        }`}
      >
        <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
        <span className={`${labelClass} text-left`}>{item.label}</span>
        {item.liveBadgeFromChildren ? (
          liveBadge !== undefined && liveBadge > 0 ? (
            <span className={GROUP_ACTIVITY_DOT_CLASS} title="New financial activity" aria-hidden />
          ) : null
        ) : liveBadge !== undefined && liveBadge > 0 ? (
          <span className={BADGE_CLASS}>{liveBadge > 9 ? "9+" : liveBadge}</span>
        ) : null}
        {/* The chevron itself always stays — even icon-only, a group must
            still look expandable — but hides at the exact same breakpoint
            the label reappears at compact widths, where its own indented
            child list already makes the group's open/closed state obvious. */}
        <ChevronIcon
          size={13}
          aria-hidden
          className={`flex-shrink-0 text-mute3 transition-transform ${compact ? "hidden lg:block" : ""} ${expanded ? "" : "-rotate-90"}`}
        />
      </button>
      {expanded ? (
        <div className="flex flex-col gap-0.5 pb-1 pl-3">
          {item.children.map((child) => {
            const childActive = isNavHrefActive(child.href, pathname, searchParams, child.isDefault);
            const childPending = isPendingFor(child.href, child.isDefault);
            return (
              <PendingLink
                key={child.href}
                href={withBranchParam(child.href, branch)}
                onClick={onNavigate}
                title={child.label}
                aria-label={child.reportCategoryId && reportBadges[child.reportCategoryId] > 0
                  ? `${child.label}, new activity` : child.label}
                className={`flex min-h-[38px] items-center gap-2.5 border-l-2 px-3 text-[13px] ${rowJustify} ${
                  childActive
                    ? "border-hi bg-[#3a2d24] font-bold text-paper"
                    : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
                }`}
              >
                {child.icon ? <child.icon size={15} className="flex-shrink-0" aria-hidden /> : null}
                <span className={labelClass}>{child.label}</span>
                {childPending ? (
                  <SpinnerIcon size={13} className="flex-shrink-0 animate-spin text-mute3" aria-hidden />
                ) : child.reportCategoryId ? (
                  reportBadges[child.reportCategoryId] > 0 ? (
                    <UnreadIndicator />
                  ) : null
                ) : child.count !== undefined ? (
                  <span className={`flex-shrink-0 text-[10.5px] text-mute3 ${compact ? "hidden lg:inline" : ""}`}>
                    {child.count}
                  </span>
                ) : null}
              </PendingLink>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function parseHref(href: string): { pathname: string; params: URLSearchParams } {
  const [pathname, query = ""] = href.split("?");
  return { pathname, params: new URLSearchParams(query) };
}
