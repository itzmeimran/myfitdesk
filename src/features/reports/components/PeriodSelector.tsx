"use client";

import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { MAX_CUSTOM_RANGE_DAYS, type PeriodKind } from "../period";

const PRESETS: { kind: PeriodKind; label: string }[] = [
  { kind: "month", label: "This month" },
  { kind: "quarter", label: "This quarter" },
  { kind: "year", label: "This year" },
  { kind: "custom", label: "Custom range" },
];

/**
 * The one control row that scopes everything below it.
 *
 * State lives in the URL, matching `?branch=` — the app's existing
 * convention (plan.md §6.4) — so a report is linkable, survives a refresh,
 * and works with the back button. The aggregation stays on the server;
 * changing a period is a navigation, not a client-side recompute.
 *
 * `useTransition` is what makes that feel immediate: React keeps the
 * previous report on screen while the new one loads instead of tearing it
 * down for a skeleton, so no value ever flashes to zero and nothing below
 * shifts position. The pending state is a label change plus a reduced
 * opacity on the content — never an animation that delays reading a figure.
 */
export function PeriodSelector({
  periodKind,
  startDate,
  endDate,
  todayIso,
  branches,
  scope,
  currentBranchId,
}: {
  periodKind: PeriodKind;
  startDate: string;
  endDate: string;
  todayIso: string;
  branches: { id: string; name: string }[];
  scope: "branch" | "all";
  currentBranchId: string | null;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The shared dashboard transition rather than a local one, so a period or
  // branch change also shows the top progress bar and lets
  // ReportPendingContent dim the current figures while the new ones load.
  const { pendingHref, navigate } = useNavigationPending();
  // Only for navigations within this page — the shared state is also set by
  // a sidebar link to another screen, which shouldn't read as "Updating".
  const isPending = pendingHref !== null && pendingHref.split("?")[0] === pathname;

  const [draftStart, setDraftStart] = useState(startDate);
  const [draftEnd, setDraftEnd] = useState(endDate);
  const [resolved, setResolved] = useState({ startDate, endDate });

  // The pickers hold their own value so a freshly-picked date shows
  // immediately, before the server has re-rendered the report — but they
  // must follow the resolved period when it changes underneath them (a
  // preset click, a back-navigation, a clamped over-long range). React's
  // documented "adjust state during render" pattern, not an effect: an
  // effect would paint the stale value first and then correct it.
  if (resolved.startDate !== startDate || resolved.endDate !== endDate) {
    setResolved({ startDate, endDate });
    setDraftStart(startDate);
    setDraftEnd(endDate);
  }

  const push = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    // A new period or scope means a new result set, so a table sitting on
    // page 4 of the old one would land past the end of the new one.
    next.delete("page");
    navigate(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const selectPreset = (kind: PeriodKind) => {
    if (kind === "custom") {
      push({ period: "custom", start: draftStart, end: draftEnd });
      return;
    }
    push({ period: kind, start: null, end: null });
  };

  const applyCustom = (start: string, end: string) => {
    if (!start || !end) return;
    push({ period: "custom", start, end });
  };

  const busy = isPending;
  const rangeTooLong =
    draftStart && draftEnd
      ? (new Date(draftEnd).getTime() - new Date(draftStart).getTime()) / 86_400_000 + 1 >
        MAX_CUSTOM_RANGE_DAYS
      : false;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="flex flex-wrap gap-0 border-[1.5px] border-line"
          role="group"
          aria-label="Report period"
        >
          {PRESETS.map((preset) => (
            <button
              key={preset.kind}
              type="button"
              onClick={() => selectPreset(preset.kind)}
              aria-pressed={periodKind === preset.kind}
              className={`min-h-[38px] px-3 text-[11px] font-bold transition-colors ${
                periodKind === preset.kind
                  ? "bg-ink text-paper"
                  : "text-mute hover:bg-sand/60 hover:text-ink"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {branches.length > 1 ? (
          // `flex-wrap` lets "All branches" drop to its own row rather than
          // being forced off the edge of the screen. That alone isn't
          // enough, though: a branch name with no spaces at all (a single
          // long compound business name) has no word-wrap opportunity, and
          // a flex container's *max-content* size — what the browser uses
          // to decide whether/how to size this group — is defined as the
          // width text would take with NO wrapping at all, regardless of
          // `break-words`/`overflow-wrap`, which only ever affects the
          // *minimum* content size. Left uncapped, that single word's real
          // (huge) unbroken width leaks into this group's sizing and pushes
          // "All branches" past the viewport. `max-w-[55vw]` bounds it to a
          // real, finite number so the browser never has to reason about
          // "how wide would this be unwrapped" in the first place — real
          // branch names (which do have spaces) are never affected, since
          // they're nowhere near this width on any screen this cap applies to.
          <div className="flex flex-wrap border-[1.5px] border-line" role="group" aria-label="Branch scope">
            <button
              type="button"
              onClick={() => push({ scope: "branch" })}
              aria-pressed={scope === "branch"}
              className={`min-h-[38px] min-w-0 max-w-[55vw] break-words px-3 text-[11px] font-bold transition-colors ${
                scope === "branch" ? "bg-ink text-paper" : "text-mute hover:bg-sand/60 hover:text-ink"
              }`}
            >
              {branches.find((b) => b.id === currentBranchId)?.name ?? "This branch"}
            </button>
            <button
              type="button"
              onClick={() => push({ scope: "all" })}
              aria-pressed={scope === "all"}
              className={`min-h-[38px] flex-shrink-0 px-3 text-[11px] font-bold transition-colors ${
                scope === "all" ? "bg-ink text-paper" : "text-mute hover:bg-sand/60 hover:text-ink"
              }`}
            >
              All branches
            </button>
          </div>
        ) : null}

        {busy ? (
          <span className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
            <SpinnerIcon size={ICON_SIZE.button} className="animate-spin" aria-hidden />
            Updating
          </span>
        ) : null}
        <span aria-live="polite" className="sr-only">
          {busy ? "Updating the report" : ""}
        </span>
      </div>

      {periodKind === "custom" ? (
        <div className="flex flex-wrap items-end gap-2.5 border-[1.5px] border-line p-2.5">
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">From</span>
            <input
              type="date"
              value={draftStart}
              max={draftEnd || todayIso}
              onChange={(e) => {
                setDraftStart(e.target.value);
                applyCustom(e.target.value, draftEnd);
              }}
              className="min-h-[38px] border-[1.5px] border-line bg-paper px-2.5 text-[12px] focus:border-ink focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">To</span>
            <input
              type="date"
              value={draftEnd}
              min={draftStart}
              onChange={(e) => {
                setDraftEnd(e.target.value);
                applyCustom(draftStart, e.target.value);
              }}
              className="min-h-[38px] border-[1.5px] border-line bg-paper px-2.5 text-[12px] focus:border-ink focus:outline-none"
            />
          </label>
          {rangeTooLong ? (
            <p className="text-[10.5px] text-accent">
              Ranges are capped at {MAX_CUSTOM_RANGE_DAYS} days — the report shows the last{" "}
              {MAX_CUSTOM_RANGE_DAYS} days of the range you picked.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
