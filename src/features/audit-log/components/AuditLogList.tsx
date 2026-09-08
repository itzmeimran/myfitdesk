"use client";

import { useState } from "react";
import { AsyncButton } from "@/components/AsyncButton";
import type { AuditLogEntry } from "@/features/audit-log/queries";
import { loadMoreAuditLog } from "@/app/dashboard/audit-log/actions";
import {
  actionLabel,
  fieldLabel,
  formatTimestamp,
  formatValue,
  meaningfulChangedFields,
  tableLabel,
} from "@/features/audit-log/describe";

/** Internal bookkeeping columns, not business content — left out of an
 * expanded INSERT/DELETE row's field list the same way `meaningfulChangedFields`
 * strips them from an UPDATE's diff. */
const INTERNAL_FIELDS = new Set(["id", "organization_id", "created_at", "updated_at"]);

export function AuditLogList({
  initialEntries,
  initialCursor,
  actorNames,
}: {
  initialEntries: AuditLogEntry[];
  initialCursor: number | null;
  actorNames: Record<string, string>;
}) {
  const [entries, setEntries] = useState(initialEntries);
  const [cursor, setCursor] = useState(initialCursor);
  const [error, setError] = useState<string | null>(null);

  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
        <span className="font-display text-base">Nothing here yet</span>
        <p className="text-[12px] text-mute">
          Every sale, payment, plan edit and staff change will show up here as it happens.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col">
        {entries.map((entry) => (
          <AuditLogRow key={entry.id} entry={entry} actorName={entry.actorId ? actorNames[entry.actorId] : null} />
        ))}
      </div>

      {error ? <p className="text-[11.5px] leading-relaxed text-accent">{error}</p> : null}

      {cursor !== null ? (
        <AsyncButton
          pendingLabel="Loading…"
          className="self-center border-[1.5px] border-ink px-4 py-2 text-[11px] font-bold uppercase tracking-[0.1em] transition hover:bg-ink hover:text-hi"
          onClick={async () => {
            const result = await loadMoreAuditLog(cursor);
            if ("error" in result) {
              setError(result.error);
              return;
            }
            setError(null);
            setEntries((prev) => [...prev, ...result.entries]);
            setCursor(result.nextCursor);
          }}
        >
          Load more
        </AsyncButton>
      ) : null}
    </div>
  );
}

function AuditLogRow({ entry, actorName }: { entry: AuditLogEntry; actorName: string | null }) {
  const [open, setOpen] = useState(false);
  const changed = entry.action === "UPDATE" ? meaningfulChangedFields(entry) : [];
  const who = actorName ?? (entry.actorId ? "A former staff member" : "System");

  return (
    <div className="flex flex-col border-b border-line py-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="press-scale flex items-center gap-3 text-left"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13px] font-bold">
            {who} {actionLabel(entry.action).toLowerCase()} a {tableLabel(entry.tableName).toLowerCase()}
          </span>
          <span className="text-[10.5px] text-mute">
            {formatTimestamp(entry.at)}
            {entry.action === "UPDATE" && changed.length > 0
              ? ` · ${changed.length} field${changed.length === 1 ? "" : "s"} changed`
              : null}
          </span>
        </div>
        <span className="flex-shrink-0 text-[10px] font-bold uppercase tracking-[0.08em] text-mute">
          {open ? "Hide" : "Details"}
        </span>
      </button>

      {open ? (
        <div className="mt-2.5 flex flex-col gap-1.5 border-[1.5px] border-line px-3 py-2.5">
          {entry.action === "UPDATE" ? (
            changed.length > 0 ? (
              changed.map((field) => (
                <div key={field} className="flex flex-col gap-0.5 text-[11.5px]">
                  <span className="font-bold capitalize">{fieldLabel(field)}</span>
                  <span className="text-mute">
                    {formatValue(entry.before?.[field])} <span className="text-line">→</span>{" "}
                    {formatValue(entry.after?.[field])}
                  </span>
                </div>
              ))
            ) : (
              <span className="text-[11.5px] text-mute">No field changes beyond timestamps.</span>
            )
          ) : (
            <FieldList data={entry.action === "INSERT" ? entry.after : entry.before} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function FieldList({ data }: { data: Record<string, unknown> | null }) {
  if (!data) return <span className="text-[11.5px] text-mute">No record snapshot.</span>;
  const fields = Object.keys(data).filter((key) => !INTERNAL_FIELDS.has(key));
  if (fields.length === 0) return <span className="text-[11.5px] text-mute">Nothing beyond the record id.</span>;

  return (
    <>
      {fields.map((field) => (
        <div key={field} className="flex items-baseline justify-between gap-3 text-[11.5px]">
          <span className="flex-shrink-0 font-bold capitalize">{fieldLabel(field)}</span>
          <span className="truncate text-right text-mute">{formatValue(data[field])}</span>
        </div>
      ))}
    </>
  );
}
