"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "@/components/Select";
import { ICON_SIZE } from "@/core/ui/icon-size";

const DATE_INPUT_CLASS =
  "min-h-[36px] w-full min-w-0 border-[1.5px] border-line bg-paper px-2 text-[12px] focus:border-ink focus:outline-none";
const FIELD_LABEL_CLASS = "text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute";
const SUBFIELD_LABEL_CLASS = "text-[9px] font-bold uppercase tracking-[0.1em] text-mute";

/**
 * The compact "Filters" popover — everything that isn't the Status dropdown:
 * membership plan, expiry date range, joining date range, and (when this
 * role can actually see payments) payment status. Staged locally and only
 * written to the URL on "Apply filters", so opening the popover to look
 * around never changes the list underneath it. Its own Plan/Payment-status
 * fields use the same shared `Select` dropdown as Status/Sort — one dropdown
 * component, used everywhere a single value is picked, rather than each
 * field inventing its own. Branch is deliberately not offered here — the
 * page is already scoped to one branch via the header's own branch
 * switcher, so a second branch control here would just disagree with it.
 */
export function MembersAdvancedFilters({
  planOptions,
  showPaymentFilter,
}: {
  planOptions: string[];
  showPaymentFilter: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const popoverRef = useRef<HTMLDivElement>(null);

  const urlPlan = searchParams.get("plan") ?? "";
  const urlExpiryFrom = searchParams.get("expiryFrom") ?? "";
  const urlExpiryTo = searchParams.get("expiryTo") ?? "";
  const urlJoinFrom = searchParams.get("joinFrom") ?? "";
  const urlJoinTo = searchParams.get("joinTo") ?? "";
  const urlPay = showPaymentFilter ? (searchParams.get("pay") ?? "") : "";

  const [plan, setPlan] = useState(urlPlan);
  const [expiryFrom, setExpiryFrom] = useState(urlExpiryFrom);
  const [expiryTo, setExpiryTo] = useState(urlExpiryTo);
  const [joinFrom, setJoinFrom] = useState(urlJoinFrom);
  const [joinTo, setJoinTo] = useState(urlJoinTo);
  const [pay, setPay] = useState(urlPay);

  function openPanel() {
    // Re-sync the draft from the URL every time it opens — a popover closed
    // without Apply must not leave stale edits behind for next time.
    setPlan(urlPlan);
    setExpiryFrom(urlExpiryFrom);
    setExpiryTo(urlExpiryTo);
    setJoinFrom(urlJoinFrom);
    setJoinTo(urlJoinTo);
    setPay(urlPay);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function pushParams(next: Record<string, string>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete("page");
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
    setOpen(false);
  }

  function apply() {
    pushParams({ plan, expiryFrom, expiryTo, joinFrom, joinTo, pay });
  }

  function clearAll() {
    setPlan("");
    setExpiryFrom("");
    setExpiryTo("");
    setJoinFrom("");
    setJoinTo("");
    setPay("");
    pushParams({ plan: "", expiryFrom: "", expiryTo: "", joinFrom: "", joinTo: "", pay: "" });
  }

  const activeCount = [urlPlan, urlExpiryFrom || urlExpiryTo, urlJoinFrom || urlJoinTo, urlPay].filter(
    Boolean,
  ).length;

  const planSelectOptions = [
    { value: "", label: "Any plan" },
    ...planOptions.map((p) => ({ value: p, label: p })),
  ];
  const paySelectOptions = [
    { value: "", label: "Any" },
    { value: "due", label: "Payment due" },
  ];

  return (
    <div className="relative min-w-0" ref={popoverRef}>
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openPanel())}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`flex min-h-[34px] w-full items-center justify-center gap-2 border-[1.5px] px-3 text-[11.5px] font-bold transition-colors sm:w-auto ${
          activeCount > 0 ? "border-ink bg-sand/50 text-ink" : "border-line text-ink hover:border-mute3"
        }`}
      >
        <FunnelIcon />
        Filters{activeCount > 0 ? ` (${activeCount})` : ""}
      </button>

      {open ? (
        <div className="fade-in absolute right-0 top-[calc(100%+6px)] z-[55] flex w-[min(320px,88vw)] flex-col gap-3 border-[1.5px] border-ink bg-paper p-3.5 shadow-[0_10px_30px_rgba(20,14,10,0.18)]">
          <div className="flex flex-col gap-1">
            <span className={FIELD_LABEL_CLASS}>Membership plan</span>
            <Select
              options={planSelectOptions}
              value={plan}
              onChange={setPlan}
              placeholder="Any plan"
              aria-label="Membership plan"
            />
          </div>

          <div className="flex flex-col gap-1">
            <span className={FIELD_LABEL_CLASS}>Expiry date range</span>
            <div className="flex items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={SUBFIELD_LABEL_CLASS}>From</span>
                <input
                  type="date"
                  value={expiryFrom}
                  onChange={(e) => setExpiryFrom(e.target.value)}
                  className={DATE_INPUT_CLASS}
                />
              </label>
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={SUBFIELD_LABEL_CLASS}>To</span>
                <input
                  type="date"
                  value={expiryTo}
                  onChange={(e) => setExpiryTo(e.target.value)}
                  className={DATE_INPUT_CLASS}
                />
              </label>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <span className={FIELD_LABEL_CLASS}>Joining date range</span>
            <div className="flex items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={SUBFIELD_LABEL_CLASS}>From</span>
                <input
                  type="date"
                  value={joinFrom}
                  onChange={(e) => setJoinFrom(e.target.value)}
                  className={DATE_INPUT_CLASS}
                />
              </label>
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={SUBFIELD_LABEL_CLASS}>To</span>
                <input
                  type="date"
                  value={joinTo}
                  onChange={(e) => setJoinTo(e.target.value)}
                  className={DATE_INPUT_CLASS}
                />
              </label>
            </div>
          </div>

          {showPaymentFilter ? (
            <div className="flex flex-col gap-1">
              <span className={FIELD_LABEL_CLASS}>Payment status</span>
              <Select
                options={paySelectOptions}
                value={pay}
                onChange={setPay}
                placeholder="Any"
                aria-label="Payment status"
              />
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
            <button type="button" onClick={clearAll} className="text-[11px] font-bold text-mute hover:text-ink">
              Clear all
            </button>
            <button
              type="button"
              onClick={apply}
              disabled={isPending}
              className="bg-ink px-3 py-1.5 text-[11px] font-bold text-paper transition-colors hover:bg-accent disabled:opacity-60"
            >
              Apply filters
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FunnelIcon() {
  return (
    <svg width={ICON_SIZE.button} height={ICON_SIZE.button} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 5h16l-6 7.5V19l-4 2v-8.5L4 5Z"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
