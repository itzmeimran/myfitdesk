"use client";

import { useMemo, useState } from "react";
import { APP_TIME_ZONE, zonedDayIso } from "@/core/dates/timezone";
import { AsyncButton } from "@/components/AsyncButton";
import { EmptyState } from "@/components/EmptyState";
import { KpiBand } from "@/components/KpiBand";
import { Select } from "@/components/Select";
import { FOCUS_RING } from "@/core/ui/button-styles";
import {
  AuditLogIcon,
  ChevronIcon,
  PaymentsIcon,
  PlansIcon,
  RenewIcon,
  RolesIcon,
  SearchIcon,
  type IconType,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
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

type AreaFilter = "all" | "payments" | "member_subscriptions" | "membership_plans" | "staff_memberships";
type ActionFilter = "all" | AuditLogEntry["action"];

const AREA_OPTIONS: { value: AreaFilter; label: string }[] = [
  { value: "all", label: "All areas" },
  { value: "payments", label: "Payments" },
  { value: "member_subscriptions", label: "Memberships" },
  { value: "membership_plans", label: "Plans" },
  { value: "staff_memberships", label: "Team" },
];

const ACTION_OPTIONS = [
  { value: "all", label: "All actions" },
  { value: "INSERT", label: "Created" },
  { value: "UPDATE", label: "Updated" },
  { value: "DELETE", label: "Deleted" },
] as const;

const AREA_ICONS: Record<string, IconType> = {
  payments: PaymentsIcon,
  member_subscriptions: RenewIcon,
  membership_plans: PlansIcon,
  staff_memberships: RolesIcon,
};

function actorName(entry: AuditLogEntry, actorNames: Record<string, string>): string {
  return (entry.actorId ? actorNames[entry.actorId] : null) ?? (entry.actorId ? "Former staff member" : "System");
}

function dayKey(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : zonedDayIso(date, APP_TIME_ZONE);
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Earlier";

  const now = new Date();
  const todayIso = zonedDayIso(now, APP_TIME_ZONE);
  const dateIso = zonedDayIso(date, APP_TIME_ZONE);
  const daysAgo = Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${dateIso}T00:00:00Z`)) / 86_400_000);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: APP_TIME_ZONE,
    day: "numeric",
    month: "long",
    year: dateIso.slice(0, 4) === todayIso.slice(0, 4) ? undefined : "numeric",
  }).format(date);
}

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: APP_TIME_ZONE }).format(date);
}

function changeSummary(entry: AuditLogEntry): string {
  if (entry.action === "INSERT") return "A new record was added";
  if (entry.action === "DELETE") return "The record was removed";
  const changed = meaningfulChangedFields(entry).map(fieldLabel);
  if (changed.length === 0) return "Only system timestamps changed";
  if (changed.length === 1) return `${changed[0]} changed`;
  if (changed.length === 2) return `${changed[0]} and ${changed[1]} changed`;
  return `${changed[0]}, ${changed[1]} and ${changed.length - 2} more changed`;
}

function searchableText(entry: AuditLogEntry, actorNames: Record<string, string>): string {
  return [
    actorName(entry, actorNames),
    actionLabel(entry.action),
    tableLabel(entry.tableName),
    ...meaningfulChangedFields(entry).map(fieldLabel),
    JSON.stringify(entry.before ?? {}),
    JSON.stringify(entry.after ?? {}),
  ]
    .join(" ")
    .toLowerCase();
}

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
  const [query, setQuery] = useState("");
  const [area, setArea] = useState<AreaFilter>("all");
  const [action, setAction] = useState<ActionFilter>("all");

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      entries.filter((entry) => {
        if (area !== "all" && entry.tableName !== area) return false;
        if (action !== "all" && entry.action !== action) return false;
        return !q || searchableText(entry, actorNames).includes(q);
      }),
    [entries, area, action, q, actorNames],
  );

  const groups = useMemo(() => {
    const grouped = new Map<string, { label: string; entries: AuditLogEntry[] }>();
    for (const entry of filtered) {
      const key = dayKey(entry.at);
      const group = grouped.get(key);
      if (group) group.entries.push(entry);
      else grouped.set(key, { label: dayLabel(entry.at), entries: [entry] });
    }
    return [...grouped.values()];
  }, [filtered]);

  const contributors = new Set(entries.map((entry) => entry.actorId ?? "system")).size;
  const filtersActive = Boolean(q) || area !== "all" || action !== "all";

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={AuditLogIcon}
        title="No activity yet"
        body="Membership sales, payments, plan edits and team changes will appear here automatically."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <KpiBand
        heroFill="ink"
        hero={{
          label: cursor ? "Recent events loaded" : "Events in this log",
          value: String(entries.length),
          note: "Newest records first",
        }}
        items={[
          {
            label: contributors === 1 ? "Contributor" : "Contributors",
            value: String(contributors),
            note: "People and system activity",
          },
          {
            label: "Latest change",
            value: entries[0] ? dayLabel(entries[0].at) : "—",
            note: entries[0] ? timeLabel(entries[0].at) : null,
          },
        ]}
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <label className="flex min-h-[42px] min-w-0 flex-1 items-center gap-2.5 border-[1.5px] border-line bg-paper px-3.5">
            <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute2" aria-hidden />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search people, areas or changed fields"
              aria-label="Search activity"
              className="w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute2"
            />
          </label>
          <Select
            value={area}
            onChange={(value) => setArea(value as AreaFilter)}
            options={AREA_OPTIONS}
            aria-label="Filter by area"
            className="w-full lg:w-[168px] lg:flex-shrink-0"
          />
          <Select
            value={action}
            onChange={(value) => setAction(value as ActionFilter)}
            options={ACTION_OPTIONS}
            aria-label="Filter by action"
            className="w-full lg:w-[150px] lg:flex-shrink-0"
          />
        </div>

        <div className="flex min-h-5 items-center justify-between gap-3 text-[10.5px] text-mute">
          <span>
            Showing <strong className="font-bold text-ink">{filtered.length}</strong> of {entries.length} loaded events
          </span>
          {filtersActive ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setArea("all");
                setAction("all");
              }}
              className={`text-[11.5px] font-bold text-accent transition-colors hover:text-ink ${FOCUS_RING}`}
            >
              Clear filters
            </button>
          ) : null}
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={SearchIcon}
          title="No matching activity"
          body="Try another person, area, changed field or action."
        />
      ) : (
        <div className="flex flex-col gap-7">
          {groups.map((group) => (
            <section key={group.label} className="flex flex-col gap-2.5">
              <div className="flex items-center gap-3">
                <h2 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
                  {group.label}
                </h2>
                <span className="h-px flex-1 bg-line" aria-hidden />
                <span className="text-[10.5px] font-bold tabular-nums text-mute2">
                  {group.entries.length} {group.entries.length === 1 ? "event" : "events"}
                </span>
              </div>
              <div className="border-[1.5px] border-line bg-paper">
                {group.entries.map((entry) => (
                  <AuditLogRow key={entry.id} entry={entry} actorName={actorName(entry, actorNames)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {error ? <p className="text-center text-[11.5px] leading-relaxed text-accent">{error}</p> : null}

      {cursor !== null ? (
        <div className="flex flex-col items-center gap-2">
          <AsyncButton
            pendingLabel="Loading…"
            className="border-[1.5px] border-ink px-4 py-2 text-[11px] font-bold uppercase tracking-[0.1em] transition hover:bg-ink hover:text-hi"
            onClick={async () => {
              const result = await loadMoreAuditLog(cursor);
              if ("error" in result) {
                setError(result.error);
                return;
              }
              setError(null);
              setEntries((previous) => [...previous, ...result.entries]);
              setCursor(result.nextCursor);
            }}
          >
            Load older activity
          </AsyncButton>
          <span className="text-[10px] text-mute2">Search and filters apply to activity already loaded.</span>
        </div>
      ) : (
        <p className="text-center text-[10.5px] text-mute2">You&apos;ve reached the start of the activity log.</p>
      )}
    </div>
  );
}

function AuditLogRow({ entry, actorName }: { entry: AuditLogEntry; actorName: string }) {
  const [open, setOpen] = useState(false);
  const changed = entry.action === "UPDATE" ? meaningfulChangedFields(entry) : [];
  const Icon = AREA_ICONS[entry.tableName] ?? AuditLogIcon;

  return (
    <article className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className={`group flex w-full items-start gap-3 px-3.5 py-3.5 text-left transition-colors hover:bg-sand/35 sm:items-center sm:px-4 ${FOCUS_RING}`}
      >
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center bg-sand text-mute group-hover:text-ink">
          <Icon size={18} aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[13px] font-bold leading-snug tracking-[-0.005em] sm:text-[13.5px]">
            {actorName} {actionLabel(entry.action).toLowerCase()} a {tableLabel(entry.tableName).toLowerCase()}
          </span>
          <span className="text-[10.5px] leading-relaxed text-mute">{changeSummary(entry)}</span>
        </span>
        <span className="flex flex-shrink-0 items-center gap-2 pl-1">
          <span className="text-[9.5px] tabular-nums text-mute2 sm:hidden" title={formatTimestamp(entry.at)}>
            {timeLabel(entry.at)}
          </span>
          <span className="hidden flex-col items-end gap-1 sm:flex">
            <ActionBadge action={entry.action} />
            <span className="text-[10px] tabular-nums text-mute2" title={formatTimestamp(entry.at)}>
              {timeLabel(entry.at)}
            </span>
          </span>
          <ChevronIcon
            size={15}
            aria-hidden
            className={`text-mute2 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      {open ? (
        <div className="border-t border-line bg-sand/30 px-3.5 py-4 sm:px-[4.25rem] sm:py-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:hidden">
              <ActionBadge action={entry.action} />
              <span className="text-[10px] text-mute2">{formatTimestamp(entry.at)}</span>
            </div>
            <span className="hidden text-[10px] font-bold uppercase tracking-[0.12em] text-mute sm:block">
              {entry.action === "UPDATE" ? "Changes" : "Record snapshot"}
            </span>
            <span className="text-[10px] text-mute2">Event #{entry.id}</span>
          </div>

          {entry.action === "UPDATE" ? (
            changed.length > 0 ? (
              <div className="border-[1.5px] border-line bg-paper">
                {changed.map((field) => (
                  <ChangeRow
                    key={field}
                    field={field}
                    before={entry.before?.[field]}
                    after={entry.after?.[field]}
                    beforeRecord={entry.before}
                    afterRecord={entry.after}
                  />
                ))}
              </div>
            ) : (
              <p className="text-[11.5px] text-mute">No business fields changed; only system timestamps were updated.</p>
            )
          ) : (
            <FieldList data={entry.action === "INSERT" ? entry.after : entry.before} />
          )}
        </div>
      ) : null}
    </article>
  );
}

function ActionBadge({ action }: { action: AuditLogEntry["action"] }) {
  return (
    <span className="bg-sand px-1.5 py-1 text-[8.5px] font-bold uppercase tracking-[0.1em] text-mute">
      {actionLabel(action)}
    </span>
  );
}

function ChangeRow({
  field,
  before,
  after,
  beforeRecord,
  afterRecord,
}: {
  field: string;
  before: unknown;
  after: unknown;
  beforeRecord: Record<string, unknown> | null;
  afterRecord: Record<string, unknown> | null;
}) {
  return (
    <div className="grid gap-2 border-b border-line px-3 py-3 last:border-b-0 sm:grid-cols-[minmax(110px,0.7fr)_1fr_20px_1fr] sm:items-center sm:gap-3">
      <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-mute">{fieldLabel(field)}</span>
      <ValueBlock label="Before" value={before} field={field} record={beforeRecord} />
      <span className="hidden text-center text-mute3 sm:block" aria-hidden>→</span>
      <ValueBlock label="After" value={after} field={field} record={afterRecord} after />
    </div>
  );
}

function ValueBlock({
  label,
  value,
  field,
  record,
  after = false,
}: {
  label: string;
  value: unknown;
  field: string;
  record: Record<string, unknown> | null;
  after?: boolean;
}) {
  return (
    <span className={`min-w-0 border-l-2 px-2.5 py-1.5 ${after ? "border-ink bg-paper" : "border-line bg-sand/50"}`}>
      <span className="block text-[8.5px] font-bold uppercase tracking-[0.1em] text-mute2">{label}</span>
      <span className="block break-words text-[11.5px] font-medium text-ink">{formatValue(value, field, record)}</span>
    </span>
  );
}

function FieldList({ data }: { data: Record<string, unknown> | null }) {
  if (!data) return <span className="text-[11.5px] text-mute">No record snapshot was saved.</span>;
  const fields = Object.keys(data).filter((key) => !INTERNAL_FIELDS.has(key));
  if (fields.length === 0) return <span className="text-[11.5px] text-mute">No business fields were saved.</span>;

  return (
    <div className="grid border-[1.5px] border-line bg-paper sm:grid-cols-2">
      {fields.map((field) => (
        <div key={field} className="min-w-0 border-b border-line px-3 py-2.5 odd:sm:border-r last:border-b-0">
          <span className="block text-[8.5px] font-bold uppercase tracking-[0.09em] text-mute2">{fieldLabel(field)}</span>
          <span className="block truncate text-[11.5px] font-medium" title={formatValue(data[field], field, data)}>
            {formatValue(data[field], field, data)}
          </span>
        </div>
      ))}
    </div>
  );
}
