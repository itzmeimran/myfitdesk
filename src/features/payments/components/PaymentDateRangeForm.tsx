"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { useNavigationPending } from "@/components/NavigationPending";

/**
 * The Transactions "custom range" control: one themed range calendar.
 * Pressing Apply inside the calendar writes `range=custom&from=&to=` into the
 * URL like every other filter here, so a filtered view is linkable and
 * back-button-able; `page` is dropped because page 3 of the old result set
 * may not exist in the new one. Clearing the selection and applying removes
 * the custom range and falls back to the page's default.
 *
 * Navigation goes through the shared dashboard transition rather than a
 * plain GET form, so the picker shows it is busy while the list reloads.
 */
export function PaymentDateRangeForm({
  initialFrom,
  initialTo,
  today,
}: {
  /** ISO dates already applied (only when `range=custom`), else "". */
  initialFrom: string;
  initialTo: string;
  /** Today in the branch's own timezone — the latest selectable day, and the
   * calendar's "Today" shortcut. */
  today: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { pendingHref, navigate } = useNavigationPending();
  const busy = pendingHref !== null && pendingHref.split("?")[0] === pathname;

  function apply(range: { from: string; to: string }) {
    const params = new URLSearchParams(searchParams.toString());
    if (range.from && range.to) {
      params.set("range", "custom");
      params.set("from", range.from);
      params.set("to", range.to);
    } else {
      params.delete("range");
      params.delete("from");
      params.delete("to");
    }
    params.delete("page");
    navigate(`${pathname}?${params.toString()}`);
  }

  return (
    // No wrapper box: this is a direct flex item of the page's single filter
    // row, so it sits on the same line as the search and the dropdowns and
    // wraps with them.
    <DatePicker
      mode="range"
      className="flex-[1_1_200px] sm:w-[236px] sm:flex-none"
      rangeValue={{ from: initialFrom, to: initialTo }}
      onRangeChange={apply}
      max={today}
      today={today}
      disabled={busy}
      align="right"
      ariaLabel="Date range"
      placeholder="Select date range"
    />
  );
}
