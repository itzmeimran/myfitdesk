"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { PrevPageIcon, NextPageIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { Select } from "@/components/Select";
import { MEMBERS_PAGE_SIZES } from "@/features/preferences/member-page-size";
import { writeMembersParams } from "@/features/members/list-view";

/** Page-size select + prev/next, matching the design's pager. Hidden below
 * 3 results, same threshold the mockup uses. `pageSizes` defaults to the
 * Members page's own options — pass a different list (e.g. Payments'
 * larger page sizes) for another screen reusing this same component. */
export function MembersPager({
  total,
  page,
  pageSize,
  unit,
  pageSizes = MEMBERS_PAGE_SIZES,
  alwaysShow = false,
  pageParam = "page",
  pageSizeParam = "pageSize",
  clientSide = false,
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
  pageParam?: string;
  pageSizeParam?: string;
  /** The list is already loaded and paged in the browser: write the URL
   * without a server request instead of navigating (Members). */
  clientSide?: boolean;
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
  const prevHref = hrefWith({ [pageParam]: String(Math.max(1, page - 1)) });
  const nextHref = hrefWith({ [pageParam]: String(Math.min(pages, page + 1)) });
  const busy = !clientSide && pendingHref !== null && pendingHref.split("?")[0] === pathname;
  const go = (next: Record<string, string>, href: string) =>
    clientSide ? writeMembersParams(searchParams, next) : navigate(href);

  return (
    <div className="flex items-center justify-between gap-2.5 pt-1">
      <span className="flex items-center gap-1.5 text-[10.5px] text-mute">
        {from}–{to} of {total} {unit}
        {busy ? <SpinnerIcon size={12} className="animate-spin" aria-hidden /> : null}
      </span>
      <span className="flex items-center gap-1">
        <Select
          aria-label="Rows per page"
          size="compact"
          value={String(pageSize)}
          disabled={busy}
          onChange={(value) => go({ [pageSizeParam]: value, [pageParam]: "1" }, hrefWith({ [pageSizeParam]: value, [pageParam]: "1" }))}
          options={pageSizes.map((s) => ({ value: String(s), label: `${s} per page` }))}
        />
        <button
          type="button"
          disabled={page <= 1 || busy}
          onClick={() => go({ [pageParam]: String(Math.max(1, page - 1)) }, prevHref)}
          aria-label="Previous page"
          className="press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-ink transition-colors hover:border-ink disabled:pointer-events-none disabled:opacity-40"
        >
          <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
        </button>
        <button
          type="button"
          disabled={page >= pages || busy}
          onClick={() => go({ [pageParam]: String(Math.min(pages, page + 1)) }, nextHref)}
          aria-label="Next page"
          className="press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-ink transition-colors hover:border-ink disabled:pointer-events-none disabled:opacity-40"
        >
          <NextPageIcon size={ICON_SIZE.button} aria-hidden />
        </button>
      </span>
    </div>
  );
}
