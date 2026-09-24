"use client";

import { useEffect, useRef, useState } from "react";
import { searchMembersForPayment, type MemberSearchResult } from "@/features/payments/global-payment-actions";
import { CancelIcon } from "@/core/ui/icons";

/** An optional "sell to this member" picker for the sale form — reuses the
 * global Add-payment sheet's own member search rather than a second
 * implementation of the same name-or-phone lookup. Stores the chosen id in
 * a hidden `memberId` input; leaving it empty is a walk-in sale, which this
 * schema already supports (inventory_sales.member_id is nullable). */
export function MemberPicker() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemberSearchResult[]>([]);
  const [selected, setSelected] = useState<MemberSearchResult | null>(null);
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
        <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Sold to (optional)</span>
        <div className="flex items-center justify-between gap-2 border-[1.5px] border-ink bg-ink px-3 py-2.5 text-paper">
        <input type="hidden" name="memberId" value={selected.id} />
        <span className="text-[12.5px] font-bold">
          {selected.name}
          <span className="ml-1 font-normal text-paper/70">
            · {selected.memberCode}
            {selected.phone ? ` · ${selected.phone}` : ""}
          </span>
        </span>
        <button
          type="button"
          onClick={() => {
            setSelected(null);
            setQuery("");
          }}
          aria-label="Clear selected member"
          className="text-paper/70"
        >
          <CancelIcon size={14} aria-hidden />
        </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex flex-col gap-1.5">
      <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Sold to (optional)</span>
      <input
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Search by name, phone or member ID"
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />
      {query.trim() && results.length > 0 ? (
        <div className="flex flex-col border-[1.5px] border-line">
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
              <span className="flex-shrink-0 text-mute">
                {m.memberCode}
                {m.phone ? ` · ${m.phone}` : ""}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
