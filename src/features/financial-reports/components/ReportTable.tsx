"use client";

import { useState } from "react";
import { MembersPager } from "@/features/members/components/MembersPager";
import { SearchIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { ReportTableData } from "../types";

/**
 * The one table renderer every non-Revenue-Report report shares.
 *
 * Search is deliberately client-side over the rows already on screen, not a
 * second server round trip — the underlying list is either small enough to
 * show in one page, or already DB-paginated (via `pagination`, rendered with
 * the existing `MembersPager`, which reads/writes `?page=`/`?pageSize=` and
 * preserves every other search param). Searching "the whole list" would need
 * a server search per report shape; this searches what's visible, honestly.
 */
export function ReportTable({ data }: { data: ReportTableData }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filteredRows = q
    ? data.rows.filter((row) => Object.values(row).some((v) => v.toLowerCase().includes(q)))
    : data.rows;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[17px] tracking-[-0.01em]">{data.title}</h2>
          {data.note ? <p className="mt-1 text-[12px] text-mute">{data.note}</p> : null}
        </div>
        {data.columns.length > 0 && data.rows.length > 0 ? (
          <label className="flex items-center gap-2 border-[1.5px] border-line bg-paper px-3 py-2 text-mute focus-within:border-ink">
            <SearchIcon size={ICON_SIZE.button} aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={data.searchPlaceholder}
              className="w-[170px] border-0 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-mute"
            />
          </label>
        ) : null}
      </div>

      <div className="overflow-x-auto border-[1.5px] border-line bg-paper">
        {data.columns.length === 0 || data.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] text-mute">{data.emptyMessage}</p>
        ) : filteredRows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] text-mute">No rows match your search.</p>
        ) : (
          <table className="w-full min-w-[560px] border-collapse">
            <thead>
              <tr className="bg-sand/60">
                {data.columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className={`whitespace-nowrap border-b-[1.5px] border-line px-3 py-2.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute ${
                      c.align === "right" ? "text-right" : "text-left"
                    }`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row, i) => (
                <tr key={i} className="border-b border-line/70 last:border-0 hover:bg-sand/30">
                  {data.columns.map((c) => (
                    <td
                      key={c.key}
                      className={`whitespace-nowrap px-3 py-2.5 text-[12.5px] ${
                        c.align === "right" ? "text-right tabular-nums" : "text-left"
                      }`}
                    >
                      {row[c.key] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.footer ? (
          <p className="border-t-[1.5px] border-line bg-sand/30 px-3 py-2 text-[11px] text-mute">{data.footer}</p>
        ) : null}
      </div>

      {data.pagination ? (
        <MembersPager
          total={data.pagination.total}
          page={data.pagination.page}
          pageSize={data.pagination.pageSize}
          unit={data.pagination.unit}
          pageSizes={[10, 25, 50, 100]}
        />
      ) : null}
    </div>
  );
}
