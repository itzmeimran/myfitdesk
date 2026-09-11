import type { Comparison, CountComparison } from "@/features/reports/types";
import type { ReportCategoryId, ReportId } from "./catalog";

/**
 * The shape every non-Revenue-Report report renders into — analogous to the
 * imported design's per-report `RPT` entries, except every field here is
 * computed from a real query (see `service.ts`), never hardcoded. Revenue
 * Report is deliberately not shaped this way: it keeps the existing
 * chart-rich `FinancialReport` rendering as-is (see the page's own comment).
 */

export type KpiCard = {
  label: string;
  value: string;
  hint?: string;
  comparison?: Comparison | CountComparison | null;
  comparisonLabel?: string;
};

export type ReportTableColumn = { key: string; label: string; align?: "left" | "right" };

export type ReportTableData = {
  title: string;
  note?: string;
  searchPlaceholder: string;
  columns: ReportTableColumn[];
  /** Every cell already formatted for display — money, dates, counts, all
   * as strings, matching how `report-pdf.ts`/the CSV route already render
   * this app's other tabular exports. */
  rows: Record<string, string>[];
  emptyMessage: string;
  footer?: string;
  /** Present only when the underlying list can exceed one page — rendered
   * with the existing `MembersPager`, which already reads/writes `?page=`
   * and `?pageSize=` and preserves every other search param untouched. */
  pagination?: { total: number; page: number; pageSize: number; unit: string };
};

export type ReportView = {
  id: ReportId;
  name: string;
  categoryId: ReportCategoryId;
  banner?: { title: string; body: string } | null;
  /** First entry is rendered with `emphasis` — the same "hero tile" pattern
   * the existing Revenue Report page already uses for its net-revenue card. */
  kpis: KpiCard[];
  section?: { label: string; badge?: string; kpis: KpiCard[] } | null;
  table: ReportTableData;
};
