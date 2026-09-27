"use client";

import { useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SearchIcon, CancelIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { Select } from "@/components/Select";
import { MembersAdvancedFilters } from "./MembersAdvancedFilters";
import { MembersSortMenu } from "./MembersSortMenu";

const STATUS_OPTIONS = [
  { value: "Active", label: "Active" },
  { value: "Expiring", label: "Expiring" },
  { value: "Expired", label: "Expired" },
  { value: "Frozen", label: "Frozen" },
  { value: "All", label: "All members" },
] as const;

/** The default view — no `?status=` in the URL means "Active", not "every
 * member". Picking "All members" is what writes the explicit override. */
const DEFAULT_STATUS = "Active";

/**
 * The Members toolbar: search, the Status dropdown, and the compact
 * Filters/Sort dropdowns — "Search | Status | Filters | Sort". All three
 * write to the URL (?q=, ?status=, plus whatever MembersAdvancedFilters/
 * MembersSortMenu own) so the Server Component page does the actual
 * filtering/sorting; this component and its children just stage input and
 * keep the branch/page params intact.
 *
 * Status/Sort are both the app's one shared dropdown (`Select`,
 * `@/components/Select`) rather than bespoke popovers — the same component
 * `MembersAdvancedFilters`' own Plan/Payment-status fields already use, so
 * every single-value picker on this page looks and behaves identically
 * instead of each control inventing its own trigger/list/keyboard handling.
 */
export function MembersFilterBar({
  planOptions,
  showPaymentFilter,
}: {
  planOptions: string[];
  showPaymentFilter: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const currentStatus = searchParams.get("status") ?? DEFAULT_STATUS;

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
  // status change resets ?q=) — the React-recommended alternative to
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
    <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
      <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 border-[1.5px] border-line px-3 transition-colors focus-within:border-ink">
        <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search by name, phone, email or member ID"
          aria-busy={pending}
          className="min-h-[42px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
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
            className="press-scale flex-shrink-0 px-1 leading-none text-mute transition-colors hover:text-ink"
          >
            <CancelIcon size={ICON_SIZE.button} aria-hidden />
          </button>
        ) : null}
      </label>
      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 sm:flex sm:w-auto sm:flex-wrap">
        <Select
          options={STATUS_OPTIONS}
          value={currentStatus}
          onChange={(value) => pushParams({ status: value === DEFAULT_STATUS ? null : value })}
          aria-label="Membership status"
          size="compact"
          className="min-w-0 sm:w-[126px] sm:flex-shrink-0"
        />
        <MembersAdvancedFilters planOptions={planOptions} showPaymentFilter={showPaymentFilter} />
        <MembersSortMenu />
      </div>
    </div>
  );
}
