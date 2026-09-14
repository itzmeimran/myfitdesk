"use client";

import { useState } from "react";
import { useReportCategoryBadges } from "@/features/financial-reports/components/ReportBadgesProvider";
import { categoryActivityLabel, type ReportCategoryId } from "@/features/financial-reports/catalog";

/**
 * Explains what the sidebar's "unseen activity" badge on this category was
 * actually counting — the badge alone (a bare number on the sidebar) told an
 * owner *that* something changed but never *what*, and `ReportCategoryViewTracker`
 * clears it the instant this page mounts, so by the time anyone looked for an
 * answer the count was already gone.
 *
 * `useReportCategoryBadges()` still holds the pre-clear count at this
 * component's first render: the sidebar's badge context is seeded from the
 * layout's server-rendered value (computed before this visit), and it only
 * drops to zero once `report_category_views`' realtime UPDATE arrives — which
 * can't happen before `ReportCategoryViewTracker`'s own effect has run and its
 * server action has round-tripped. Snapshotting via a lazy `useState`
 * initializer (not a plain read) is what freezes that count instead of
 * re-reading it — and therefore seeing zero — on every re-render after the
 * badge clears.
 *
 * Rendered with `key={category}` by the page so switching categories forces a
 * fresh snapshot instead of carrying over the previous category's count.
 */
export function ReportCategoryActivityBanner({ category }: { category: ReportCategoryId }) {
  const badges = useReportCategoryBadges();
  const [seenCount] = useState(() => badges[category] ?? 0);

  if (seenCount <= 0) return null;

  return (
    <p className="border-l-2 border-hi bg-hi/15 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink">
      <span className="font-bold">
        {seenCount} new {categoryActivityLabel(category, seenCount)}
      </span>{" "}
      recorded since you last opened this section — already reflected in the figures below.
    </p>
  );
}
