"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { NavItem } from "./nav-items";

/**
 * One expandable nav item — a parent row plus its `children` links. Shared
 * by `DashboardSidebar` (md+ rail) and `DashboardChrome` (phone drawer) so
 * the two surfaces render an item's disclosure identically; only row height
 * and closing-the-drawer-on-navigate differ between them, both passed in.
 *
 * Currently only "Financial Reports" ever has children (see nav-items.ts),
 * but this makes no assumption beyond that — any future grouped item works
 * the same way.
 */
export function NavGroupItem({
  item,
  active,
  activeCat,
  suffix,
  rowMinHeightClass,
  onNavigate,
}: {
  item: NavItem & { children: NonNullable<NavItem["children"]> };
  active: boolean;
  /** The current `?cat=` value, so a child link can show as active. */
  activeCat: string | null;
  /** Appended to every link, e.g. `&branch=xyz` or "" — carries the current
   * branch scope forward, matching every other nav link in this app. */
  suffix: string;
  rowMinHeightClass: string;
  onNavigate?: () => void;
}) {
  // Adjust-during-render (the same pattern PeriodSelector uses): expands
  // automatically the first time this item becomes active, but a manual
  // collapse afterwards sticks — the parent layout doesn't remount on
  // navigation, so plain `useState(active)` would only capture the very
  // first render's value.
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
        className={`flex ${rowMinHeightClass} w-full items-center gap-3.5 border-l-2 px-3 text-[14px] ${
          active
            ? "border-hi bg-[#302620] font-bold text-paper"
            : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
        }`}
      >
        <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
        <span className="flex-1 truncate text-left">{item.label}</span>
        {item.badge !== undefined ? (
          <span className="flex-shrink-0 bg-hi px-1.5 py-0.5 text-[10px] font-bold text-ink">{item.badge}</span>
        ) : null}
        <ChevronIcon
          size={13}
          aria-hidden
          className={`flex-shrink-0 text-mute3 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded ? (
        <div className="flex flex-col gap-0.5 py-0.5 pl-[19px]">
          {item.children.map((child) => {
            const childActive = active && activeCat === child.cat;
            return (
              <Link
                key={child.cat}
                href={`${item.href}?cat=${child.cat}${suffix}`}
                onClick={onNavigate}
                className={`flex min-h-[36px] items-center gap-2 border-l-2 px-3 text-[12.5px] ${
                  childActive
                    ? "border-hi bg-[#3a2d24] font-bold text-paper"
                    : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
                }`}
              >
                <span className="flex-1 truncate">{child.label}</span>
                <span className="flex-shrink-0 text-[10.5px] text-mute3">{child.count}</span>
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
