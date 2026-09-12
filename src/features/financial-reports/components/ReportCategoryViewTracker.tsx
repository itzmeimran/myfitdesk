"use client";

import { useEffect } from "react";
import { markReportCategoryViewed } from "@/features/financial-reports/actions";
import type { ReportCategoryId } from "@/features/financial-reports/catalog";

/**
 * Renders nothing — marks `category` viewed for the signed-in owner once
 * this report page has actually mounted. See `markReportCategoryViewed`'s
 * own comment for why this has to happen in a `useEffect` rather than
 * during the page's server render.
 */
export function ReportCategoryViewTracker({ category }: { category: ReportCategoryId }) {
  useEffect(() => {
    void markReportCategoryViewed(category);
  }, [category]);

  return null;
}
