"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useNavigationPending } from "@/components/NavigationPending";
import { NextPageIcon, PrevPageIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export function HistoryPager({ page, pageSize, total, pageKey = "page", tab = "history", anchor = "" }: {
  page: number; pageSize: number; total: number; pageKey?: string; tab?: "history" | "overview"; anchor?: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { pendingHref, navigate } = useNavigationPending();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  function hrefFor(nextPage: number) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", tab);
    if (nextPage <= 1) params.delete(pageKey);
    else params.set(pageKey, String(nextPage));
    return `${pathname}?${params.toString()}${anchor ? `#${anchor}` : ""}`;
  }

  const prevHref = hrefFor(Math.max(1, page - 1));
  const nextHref = hrefFor(Math.min(pages, page + 1));
  const paging = pendingHref === prevHref || pendingHref === nextHref;
  const buttonClass =
    "press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-ink hover:border-ink disabled:pointer-events-none disabled:opacity-35";

  return (
    <div className="flex items-center justify-between gap-3 border-t-[1.5px] border-line bg-sand/25 px-3.5 py-2.5 sm:px-4">
      <span className="text-[10.5px] text-mute">
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <span className="hidden text-[10.5px] font-medium text-mute min-[380px]:inline">
          Page {page} of {pages}
        </span>
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={page <= 1 || paging}
            onClick={() => navigate(prevHref, { scroll: false })}
            aria-label="Previous page"
            className={buttonClass}
          >
            {pendingHref === prevHref ? (
              <SpinnerIcon size={ICON_SIZE.button} className="animate-spin" aria-hidden />
            ) : (
              <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
            )}
          </button>
          <button
            type="button"
            disabled={page >= pages || paging}
            onClick={() => navigate(nextHref, { scroll: false })}
            aria-label="Next page"
            className={buttonClass}
          >
            {pendingHref === nextHref ? (
              <SpinnerIcon size={ICON_SIZE.button} className="animate-spin" aria-hidden />
            ) : (
              <NextPageIcon size={ICON_SIZE.button} aria-hidden />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

