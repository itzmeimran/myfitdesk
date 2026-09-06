"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { AddIcon, SearchIcon, NextPageIcon, RefreshIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { RecordPaymentForm } from "./RecordPaymentForm";
import {
  searchMembersForPayment,
  getMemberSubscriptionsForPayment,
  type MemberSearchResult,
} from "@/features/payments/global-payment-actions";
import type { SubscriptionRow } from "@/features/subscriptions/queries";

/**
 * Global "Add payment" entry point (requirement #25) — search a member by
 * name or phone, pick them, then record a payment against them directly,
 * without first navigating into their profile. Reuses RecordPaymentForm
 * as-is (the same form the member-detail page already uses) once a member
 * is selected, so the actual submit/validation logic isn't duplicated.
 */
export function AddPaymentGlobalSheet({
  label = "Add payment",
  className = "flex-shrink-0 border-none bg-ink px-4 py-2.5 text-[12px] font-bold uppercase tracking-[0.1em] text-hi",
  stacked = false,
}: {
  label?: string;
  className?: string;
  /** Renders the trigger as icon-over-label instead of icon-beside-label —
   * for the bottom tab bar (P4.3's "New Payment" tab), which needs to look
   * like every other tab in that row rather than like a pill button. Same
   * component, same search/select/record flow underneath either way. */
  stacked?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemberSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<MemberSearchResult | null>(null);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRow[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!value.trim()) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = setTimeout(() => {
      void searchMembersForPayment(value).then((r) => {
        setResults(r);
        setSearching(false);
      });
    }, 300);
  }

  function close() {
    setOpen(false);
    setQuery("");
    setResults([]);
    setSelected(null);
    setSubscriptions([]);
  }

  async function pickMember(member: MemberSearchResult) {
    setSelected(member);
    setLoadingSubs(true);
    const subs = await getMemberSubscriptionsForPayment(member.id);
    setSubscriptions(subs);
    setLoadingSubs(false);
  }

  return (
    <>
      {stacked ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`press-scale flex flex-col items-center justify-center gap-1.5 px-0.5 ${className}`}
        >
          <AddIcon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
          <span className="text-[11px] font-bold leading-none">{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`press-scale flex items-center justify-center gap-2 ${className}`}
        >
          <AddIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
          {label}
        </button>
      )}

      <Sheet
        open={open}
        onClose={close}
        eyebrow="Payment"
        title={selected ? selected.name : "Add payment"}
      >
        {!selected ? (
          <div className="flex flex-col gap-3">
            <label className="flex items-center gap-2.5 border-[1.5px] border-line px-3">
              <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
              <input
                autoFocus
                value={query}
                onChange={(e) => handleQueryChange(e.target.value)}
                placeholder="Search name or phone"
                className="min-h-[44px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
              />
            </label>

            {searching ? (
              <p className="py-6 text-center text-[12px] text-mute">Searching…</p>
            ) : results.length > 0 ? (
              <div className="flex flex-col">
                {results.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void pickMember(m)}
                    className="flex items-center gap-2.5 border-b border-line py-2.5 text-left transition-colors last:border-b-0 hover:bg-sand/40"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] font-bold">{m.name}</span>
                      <span className="text-[10.5px] text-mute">{m.phone ?? "no phone"}</span>
                    </span>
                    <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
                  </button>
                ))}
              </div>
            ) : query.trim() ? (
              <p className="py-6 text-center text-[12px] text-mute">No members match.</p>
            ) : null}
          </div>
        ) : loadingSubs ? (
          <p className="py-6 text-center text-[12px] text-mute">Loading…</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2.5 border-[1.5px] border-line px-3 py-2.5">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{selected.name}</span>
                <span className="text-[10.5px] text-mute">{selected.phone ?? "no phone"}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setSubscriptions([]);
                }}
                className="flex flex-shrink-0 items-center gap-2 text-[11px] font-bold text-accent"
              >
                <RefreshIcon size={ICON_SIZE.button} aria-hidden />
                Change
              </button>
            </div>
            <RecordPaymentForm
              memberId={selected.id}
              subscriptions={subscriptions}
              onSuccess={() => {
                router.refresh();
                close();
              }}
            />
          </div>
        )}
      </Sheet>
    </>
  );
}
