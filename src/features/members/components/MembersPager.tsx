"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PrevPageIcon, NextPageIcon } from "@/core/ui/icons";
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
}: {
  total: number;
  page: number;
  pageSize: number;
  unit: string;
  pageSizes?: number[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (total <= 3) return null;

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  function pushParams(next: Record<string, string>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) params.set(key, value);
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <div className="flex items-center justify-between gap-2.5 pt-1">
      <span className="text-[10.5px] text-mute">
        {from}–{to} of {total} {unit}
      </span>
      <span className="flex items-center gap-1">
        <select
          value={pageSize}
          onChange={(e) => pushParams({ pageSize: e.target.value, page: "1" })}
          className="border-none bg-transparent text-[10.5px] text-mute outline-none"
        >
          {pageSizes.map((s) => (
            <option key={s} value={s}>
              {s} / page
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => pushParams({ page: String(Math.max(1, page - 1)) })}
          aria-label="Previous page"
          className="flex h-8 w-8 items-center justify-center text-ink disabled:text-mute3"
        >
          <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
        </button>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => pushParams({ page: String(Math.min(pages, page + 1)) })}
          aria-label="Next page"
          className="flex h-8 w-8 items-center justify-center text-ink disabled:text-mute3"
        >
          <NextPageIcon size={ICON_SIZE.button} aria-hidden />
        </button>
      </span>
    </div>
  );
}
