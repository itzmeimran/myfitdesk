"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SearchableSelect } from "@/components/SearchableSelect";
import { BackIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { searchMembersForPayment, type MemberSearchResult } from "@/features/payments/global-payment-actions";

export function MemberPicker({ branchId, onSelectedChange }: { branchId: string; onSelectedChange?: (member: MemberSearchResult | null) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MemberSearchResult[]>([]);
  const [selected, setSelected] = useState<MemberSearchResult | null>(null);
  const [status, setStatus] = useState("Type a name, phone or member ID.");
  const revision = useRef(0);
  const search = useCallback((next: string) => { setQuery(next); setResults([]); setStatus(next.trim() ? "Searching members…" : "Type a name, phone or member ID."); }, []);
  useEffect(() => {
    const current = ++revision.current;
    const timer = setTimeout(async () => {
      if (!query.trim()) { setResults([]); setStatus("Type a name, phone or member ID."); return; }
      setStatus("Searching members…");
      try {
        const found = await searchMembersForPayment(query, branchId);
        if (current !== revision.current) return;
        setResults(found);
        setStatus("No members match this search.");
      } catch {
        if (current !== revision.current) return;
        setResults([]); setStatus("Couldn't search members. Try again.");
      }
    }, 300);
    return () => { clearTimeout(timer); revision.current += 1; };
  }, [query, branchId]);
  const choices = selected ? [selected, ...results.filter((row) => row.id !== selected.id)] : results;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">Sold to (optional)</span>
      <SearchableSelect name="memberId" aria-label="Sold to" placeholder="Walk-in customer"
        searchPlaceholder="Name, phone or member ID" remoteSearch onSearchChange={search}
        value={selected?.id ?? ""} onChange={(id) => { const next = choices.find((row) => row.id === id) ?? null; setSelected(next); onSelectedChange?.(next); }}
        options={choices.map((row) => ({ value: row.id, label: row.name, hint: [row.memberCode, row.phone].filter(Boolean).join(" · ") }))}
        emptyMessage={status} noResultsMessage={status} />
      {selected ? <Button icon={BackIcon} type="button" variant="text" size="sm" onClick={() => { setSelected(null); onSelectedChange?.(null); }}>Use walk-in customer</Button> : null}
    </div>
  );
}
