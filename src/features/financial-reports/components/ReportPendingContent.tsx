"use client";

import type { ReactNode } from "react";
import { useNavigationPending } from "@/components/NavigationPending";
import { findCategory, resolveReport, type ReportId } from "../catalog";
import { ReportBodySkeleton } from "./ReportBodySkeleton";

/**
 * What the report body shows while a navigation is in flight.
 *
 * - Heading to a *different report* (a tab, a sidebar category): the old
 *   report's figures are replaced by a skeleton. Leaving Payment Methods'
 *   numbers on screen after clicking Refunds would show the wrong report
 *   under the new tab's underline.
 * - Same report, new page/period/branch: the current figures stay, dimmed.
 *   They're the same shape, and PeriodSelector's own rule — a financial
 *   figure should never blink to an empty box while a new one loads — still
 *   holds for that case.
 * - Leaving the reports route: dimmed too; the destination's own loading
 *   state takes over once it mounts.
 */
export function ReportPendingContent({ reportId, children }: { reportId: ReportId; children: ReactNode }) {
  const { pendingHref } = useNavigationPending();
  if (!pendingHref) return <>{children}</>;

  const [path, query = ""] = pendingHref.split("?");
  if (path === "/dashboard/reports") {
    const params = new URLSearchParams(query);
    const target = resolveReport(findCategory(params.get("cat")), params.get("report"));
    if (target.id !== reportId) return <ReportBodySkeleton />;
  }

  // Same column + gap as the page wrapper these sections normally sit in
  // directly (an unwrapped fragment), so dimming doesn't collapse spacing.
  return (
    <div aria-busy="true" className="pointer-events-none flex flex-col gap-5 opacity-45 transition-opacity duration-150">
      {children}
    </div>
  );
}
