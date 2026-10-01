"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { Select } from "@/components/Select";

const METHOD_OPTIONS = [
  { value: "all", label: "All methods" },
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other offline" },
];

const DATE_RANGE_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

/**
 * Shared URL-driven navigation for both dropdowns below — same shape as
 * PeriodSelector's own `push`: read the current `?searchParams`, patch just
 * the keys this control owns, and drop `?page=` since a filter change can
 * move the current page past the end of the new, smaller result set.
 */
function usePaymentsFilterNav() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { navigate } = useNavigationPending();

  return (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    next.delete("page");
    navigate(`${pathname}?${next.toString()}`, { scroll: false });
  };
}

/** "All methods" / Cash / Card / UPI / Bank transfer — `method` is the real
 * `payments.method` value already applied server-side, so this only ever
 * navigates; it never filters in the browser. */
export function MethodFilterSelect({ method }: { method: string | null }) {
  const push = usePaymentsFilterNav();
  return (
    <Select
      options={METHOD_OPTIONS}
      value={method ?? "all"}
      onChange={(value) => push({ method: value === "all" ? null : value })}
      aria-label="Filter by payment method"
      size="compact"
      className="min-w-[140px] flex-[1_1_140px] sm:w-[150px] sm:flex-none"
    />
  );
}

/** Today / This week / This month / All time, plus a "Custom range" entry
 * that only appears while a custom from/to range is actually active — it
 * isn't a value someone picks from this list (that still needs the two date
 * inputs beside it), it just keeps the dropdown honest about what's applied
 * instead of showing a preset that isn't really selected. */
export function DateRangeFilterSelect({ range, isCustom }: { range: string; isCustom: boolean }) {
  const push = usePaymentsFilterNav();
  const options = isCustom ? [...DATE_RANGE_OPTIONS, { value: "custom", label: "Custom range" }] : DATE_RANGE_OPTIONS;
  return (
    <Select
      options={options}
      value={range}
      onChange={(value) => push({ range: value, from: null, to: null })}
      aria-label="Filter by date range"
      size="compact"
      className="min-w-[130px] flex-[1_1_130px] sm:w-[140px] sm:flex-none"
    />
  );
}
