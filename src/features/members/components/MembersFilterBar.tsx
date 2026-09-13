"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SearchIcon, CancelIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const FILTERS = ["All", "Active", "Expiring", "Expired"] as const;

/** Search + status-filter row above the members list, matching the design's
 * search bar + filter chips. Both write to the URL (?q=, ?status=) so the
 * Server Component page does the actual filtering — this component just
 * debounces typing and keeps the branch/page params intact. */
export function MembersFilterBar({ addTrigger }: { addTrigger: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const currentStatus = searchParams.get("status") ?? "All";

  const [query, setQuery] = useState(urlQuery);
  const [syncedQuery, setSyncedQuery] = useState(urlQuery);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Drives the spinner in the search field. Wrapping the navigation in a
  // transition also makes stale results a non-issue: if the user keeps
  // typing, React abandons the in-flight render for the newer one instead
  // of letting an older response land last and overwrite the list.
  const [isSearching, startTransition] = useTransition();
  // True only while the typed query is ahead of what the URL (and so the
  // rendered list) reflects — covers the debounce window as well as the
  // request itself, so the indicator appears on the first keystroke rather
  // than 300ms later.
  const pending = isSearching || query !== urlQuery;

  // Adjust local state during render when the URL changes elsewhere (e.g. a
  // filter chip resets ?q=) — the React-recommended alternative to
  // useEffect for "state derived from a prop that also needs local edits".
  if (urlQuery !== syncedQuery) {
    setSyncedQuery(urlQuery);
    setQuery(urlQuery);
  }

  function pushParams(next: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value === null || value === "") params.delete(key);
      else params.set(key, value);
    }
    params.delete("page");
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  }

  function onQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => pushParams({ q: value || null }), 300);
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2.5 border-[1.5px] border-line px-3">
          <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search name, phone or member ID"
            aria-busy={pending}
            className="min-h-[44px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
          />
          {pending ? (
            <span
              aria-label="Searching"
              role="status"
              className="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full border-[1.5px] border-line border-t-accent"
            />
          ) : query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                if (debounceRef.current) clearTimeout(debounceRef.current);
                pushParams({ q: null });
              }}
              className="flex-shrink-0 px-1 leading-none text-mute hover:text-ink"
            >
              <CancelIcon size={ICON_SIZE.button} aria-hidden />
            </button>
          ) : null}
        </label>
        {addTrigger}
      </div>
      <div className="flex gap-1.5 overflow-x-auto">
        {FILTERS.map((f) => {
          const active = currentStatus === f;
          return (
            <button
              key={f}
              type="button"
              onClick={() => pushParams({ status: f === "All" ? null : f })}
              className={`min-h-[34px] flex-shrink-0 border-[1.5px] px-3 text-[11.5px] font-bold ${
                active ? "border-ink bg-ink text-paper" : "border-line text-ink"
              }`}
            >
              {f}
            </button>
          );
        })}
      </div>
    </div>
  );
}
