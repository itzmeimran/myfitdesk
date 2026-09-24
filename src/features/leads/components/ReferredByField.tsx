"use client";

import { useEffect, useRef, useState } from "react";
import { searchMembersForPayment, type MemberSearchResult } from "@/features/payments/global-payment-actions";
import { CancelIcon } from "@/core/ui/icons";

/**
 * Phase 9's "Referred by" field — shown only when the lead's source is
 * Referral. Reuses the same member search the global Add-payment sheet and
 * the inventory sale form's "Purchased by" picker already use
 * (`searchMembersForPayment`), rather than a second lookup implementation,
 * but adds what neither of those needs: a free-text fallback for a referrer
 * who isn't a member at all.
 *
 * Picking a search result submits `referredByMemberId`; typing without
 * picking one submits `referredByName` instead. The two are mutually
 * exclusive in what's sent, matching the two nullable columns
 * (`referred_by_member_id` / `referred_by_name`, migration 0080).
 */
export function ReferredByField({
  defaultName = "",
  defaultSelected = null,
}: {
  defaultName?: string;
  /** When the lead already has a `referred_by_member_id`, render it
   * pre-selected rather than as a plain re-typeable text query. */
  defaultSelected?: { id: string; name: string; phone: string | null } | null;
}) {
  const [query, setQuery] = useState(defaultSelected ? "" : defaultName);
  const [results, setResults] = useState<MemberSearchResult[]>([]);
  const [selected, setSelected] = useState<MemberSearchResult | null>(
    defaultSelected ? { ...defaultSelected, memberCode: "" } : null,
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!query.trim() || selected) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      const found = await searchMembersForPayment(query);
      setResults(found);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, selected]);

  function onQueryChange(value: string) {
    setQuery(value);
    if (!value.trim()) setResults([]);
  }

  if (selected) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Referred by</span>
        <div className="flex items-center justify-between gap-2 border-[1.5px] border-ink bg-ink px-3 py-2.5 text-paper">
          <input type="hidden" name="referredByMemberId" value={selected.id} />
          {/* Denormalized alongside the real link so the referrer's name
           * shows up on the lead detail page and on re-edit without a join
           * back to members — the member id is still the source of truth. */}
          <input type="hidden" name="referredByName" value={selected.name} />
          <span className="text-[12.5px] font-bold">
            {selected.name}
            <span className="ml-1 font-normal text-paper/70">Member{selected.phone ? ` · ${selected.phone}` : ""}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setQuery("");
            }}
            aria-label="Clear referrer"
            className="text-paper/70"
          >
            <CancelIcon size={14} aria-hidden />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col gap-1">
      <label className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Referred by</label>
      <input
        name="referredByName"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Search a member, or type a name"
        autoComplete="off"
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] normal-case tracking-normal outline-none focus:border-ink"
      />
      {query.trim() && results.length > 0 ? (
        <div className="absolute top-full z-10 mt-1 flex w-full flex-col border-[1.5px] border-line bg-paper shadow-[0_4px_16px_rgba(0,0,0,0.12)]">
          {results.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setSelected(m);
                setResults([]);
              }}
              className="flex items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] hover:bg-sand"
            >
              <span className="min-w-0 truncate font-bold">{m.name}</span>
              <span className="flex-shrink-0 text-mute">Member{m.phone ? ` · ${m.phone}` : ""}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
