"use client";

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
}: {
  role: string;
  unreadNotifications: number;
  rowMinHeightClass: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const branch = searchParams.get("branch");
  const { pendingHref } = useNavigationPending();
  const pendingTarget = pendingHref ? parseHref(pendingHref) : null;
  const reportBadges = useReportCategoryBadges();

  const isPendingFor = (href: string, isDefault?: boolean) =>
    pendingTarget !== null && isNavHrefActive(href, pendingTarget.pathname, pendingTarget.params, isDefault);

  return (
    <>
      {navItemsForRole(role).map((item) =>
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
          />
        ) : (
          <PendingLink
            key={item.key}
            href={withBranchParam(item.href as string, branch)}
            onClick={onNavigate}
            className={`flex ${rowMinHeightClass} items-center gap-3.5 border-l-2 px-3 text-[14px] ${
              isNavHrefActive(item.href as string, pathname, searchParams)
                ? "border-hi bg-[#302620] font-bold text-paper"
                : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
            }`}
          >
            <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
            <span className="flex-1 truncate">{item.label}</span>
            {isPendingFor(item.href as string) ? (
              <SpinnerIcon size={13} className="flex-shrink-0 animate-spin text-mute3" aria-hidden />
            ) : item.href === "/dashboard/notifications" && unreadNotifications > 0 ? (
              <span className="flex h-[17px] min-w-[17px] flex-shrink-0 items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
                {unreadNotifications > 9 ? "9+" : unreadNotifications}
              </span>
            ) : null}
          </PendingLink>
        ),
      )}
    </>
  );
}

function NavGroup({
  item,
  pathname,
  searchParams,
  branch,
  rowMinHeightClass,
  isPendingFor,
  onNavigate,
  reportBadges,
}: {
  item: NavItem & { children: NavChild[] };
  pathname: string;
  searchParams: { get(name: string): string | null };
  branch: string | null;
  rowMinHeightClass: string;
  isPendingFor: (href: string, isDefault?: boolean) => boolean;
  onNavigate?: () => void;
  reportBadges: ReturnType<typeof useReportCategoryBadges>;
}) {
  const active = item.children.some((c) => isNavHrefActive(c.href, pathname, searchParams, c.isDefault));

  // Financial Reports' pill is the sum of its own children's live
  // "unseen activity" counts (ReportBadgesProvider) rather than the fixed
  // report-type total this used to carry — see nav-items.ts's own comment
  // on `liveBadgeFromChildren`.
  const liveBadge = item.liveBadgeFromChildren
    ? item.children.reduce((sum, c) => sum + (c.reportCategoryId ? reportBadges[c.reportCategoryId] ?? 0 : 0), 0)
    : item.badge;

  // Adjust-during-render (the same pattern PeriodSelector uses): opens
  // automatically the first time the group becomes active, but a manual
  // collapse afterwards sticks — the parent layout doesn't remount on
  // navigation, so plain `useState(active)` would only capture the first
  // render's value.
  const [trackedActive, setTrackedActive] = useState(active);
  const [expanded, setExpanded] = useState(active);
  if (active !== trackedActive) {
    setTrackedActive(active);
    if (active) setExpanded(true);
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        className={`flex ${rowMinHeightClass} w-full items-center gap-3.5 border-l-2 border-transparent px-3 text-[14px] ${
          active ? "font-bold text-paper" : "text-mute3 hover:bg-[#302620] hover:text-paper"
        }`}
      >
        <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
        <span className="flex-1 truncate text-left">{item.label}</span>
        {liveBadge !== undefined && liveBadge > 0 ? (
          <span className="flex h-[17px] min-w-[17px] flex-shrink-0 items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
            {liveBadge > 9 ? "9+" : liveBadge}
          </span>
        ) : null}
        <ChevronIcon
          size={13}
          aria-hidden
          className={`flex-shrink-0 text-mute3 transition-transform ${expanded ? "" : "-rotate-90"}`}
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
                className={`flex min-h-[38px] items-center gap-2.5 border-l-2 px-3 text-[13px] ${
                  childActive
                    ? "border-hi bg-[#3a2d24] font-bold text-paper"
                    : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
                }`}
              >
                {child.icon ? <child.icon size={15} className="flex-shrink-0" aria-hidden /> : null}
                <span className="flex-1 truncate">{child.label}</span>
                {childPending ? (
                  <SpinnerIcon size={13} className="flex-shrink-0 animate-spin text-mute3" aria-hidden />
                ) : child.reportCategoryId ? (
                  reportBadges[child.reportCategoryId] > 0 ? (
                    <span className="flex h-[16px] min-w-[16px] flex-shrink-0 items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
                      {reportBadges[child.reportCategoryId] > 9 ? "9+" : reportBadges[child.reportCategoryId]}
                    </span>
                  ) : null
                ) : child.count !== undefined ? (
                  <span className="flex-shrink-0 text-[10.5px] text-mute3">{child.count}</span>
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
