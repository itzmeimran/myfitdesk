"use client";

import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { useNavigationPending } from "@/components/NavigationPending";
import { SpinnerIcon } from "@/core/ui/icons";

/**
 * The Transactions "custom range" control: two themed calendars (From / To)
 * and an Apply button, replacing a pair of native `<input type="date">`
 * fields whose popup is drawn by the operating system and can't match the
 * app. Applying writes `range=custom&from=&to=` into the URL like every other
 * filter here, so a filtered view is linkable and back-button-able; `page` is
 * dropped because page 3 of the old result set may not exist in the new one.
 *
 * Navigation goes through the shared dashboard transition rather than a
 * plain GET form, so Apply shows its own pending state.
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
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);

  const busy = pendingHref !== null && pendingHref.split("?")[0] === pathname;
  const ready = Boolean(from && to);
  const unchanged = from === initialFrom && to === initialTo;

  function apply() {
    if (!ready) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("range", "custom");
    params.set("from", from);
    params.set("to", to);
    params.delete("page");
    navigate(`${pathname}?${params.toString()}`);
  }

  return (
    // No wrapper box: these are direct flex items of the page's single filter
    // row (`display: contents`), so From / To / Apply sit on the same line as
    // the search and the two dropdowns and wrap with them. The "From"/"To"
    // captions are now the placeholders and aria-labels.
    <div className="contents">
      <DatePicker
        className="flex-[1_1_128px] sm:w-[132px] sm:flex-none"
        value={from}
        onChange={setFrom}
        max={to && to < today ? to : today}
        today={today}
        ariaLabel="From date"
        placeholder="From date"
      />
      <DatePicker
        className="flex-[1_1_128px] sm:w-[132px] sm:flex-none"
        value={to}
        onChange={setTo}
        min={from || undefined}
        max={today}
        today={today}
        ariaLabel="To date"
        placeholder="To date"
        align="right"
      />
      <button
        type="button"
        onClick={apply}
        disabled={!ready || unchanged || busy}
        className="press-scale flex min-h-[36px] items-center justify-center gap-1.5 border-[1.5px] border-ink bg-ink px-3.5 text-[11.5px] font-bold text-paper transition-colors hover:bg-paper hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        {busy ? <SpinnerIcon size={12} className="animate-spin" aria-hidden /> : null}
        Apply
      </button>
    </div>
  );
}
