"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { PrevPageIcon, NextPageIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const DEFAULT_PAGE_SIZES = [3, 5, 6, 10, 25];

/** Page-size select + prev/next, matching the design's pager. Hidden below
 * 3 results, same threshold the mockup uses. `pageSizes` defaults to the
 * Members page's own options — pass a different list (e.g. Payments'
 * larger page sizes) for another screen reusing this same component. */
export function MembersPager({
  total,
  page,
  pageSize,
  unit,
  pageSizes = DEFAULT_PAGE_SIZES,
  alwaysShow = false,
}: {
  total: number;
  page: number;
  pageSize: number;
  unit: string;
  pageSizes?: number[];
  /** Show the pager for any non-empty list instead of hiding it at 3 or
   * fewer results. A short list with no pager reads as "there is no
   * pagination"; this makes the count, page size and (disabled) arrows
   * visible so it's clear the list is complete, and the controls are already
   * there the moment it grows. */
  alwaysShow?: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Through the shared dashboard transition: without it a page change here
  // sat inert for the whole server round trip (loading.tsx never fires for a
  // same-route searchParams change — see components/NavigationPending.tsx).
  const { pendingHref, navigate } = useNavigationPending();

  if (alwaysShow ? total <= 0 : total <= 3) return null;

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  function hrefWith(next: Record<string, string>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) params.set(key, value);
    return `${pathname}?${params.toString()}`;
  }
  const prevHref = hrefWith({ page: String(Math.max(1, page - 1)) });
  const nextHref = hrefWith({ page: String(Math.min(pages, page + 1)) });
  const busy = pendingHref !== null && pendingHref.split("?")[0] === pathname;

  return (
    <div className="flex items-center justify-between gap-2.5 pt-1">
      <span className="flex items-center gap-1.5 text-[10.5px] text-mute">
        {from}–{to} of {total} {unit}
        {busy ? <SpinnerIcon size={12} className="animate-spin" aria-hidden /> : null}
      </span>
      <span className="flex items-center gap-1">
        <select
          value={pageSize}
          disabled={busy}
          onChange={(e) => navigate(hrefWith({ pageSize: e.target.value, page: "1" }))}
          className="border-none bg-transparent text-[10.5px] text-mute outline-none disabled:opacity-50"
        >
          {pageSizes.map((s) => (
            <option key={s} value={s}>
              Rows per page: {s}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={page <= 1 || busy}
          onClick={() => navigate(prevHref)}
          aria-label="Previous page"
          className="press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-ink transition-colors hover:border-ink disabled:pointer-events-none disabled:opacity-40"
        >
          <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
        </button>
        <button
          type="button"
          disabled={page >= pages || busy}
          onClick={() => navigate(nextHref)}
          aria-label="Next page"
          className="press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-ink transition-colors hover:border-ink disabled:pointer-events-none disabled:opacity-40"
        >
          <NextPageIcon size={ICON_SIZE.button} aria-hidden />
        </button>
      </span>
    </div>
  );
}
