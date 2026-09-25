"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { LeadRow, LeadStatus, LeadSummary } from "../queries";
import { LEAD_STATUS_LABEL, LEAD_SOURCE_LABEL } from "../labels";
import { isFollowUpDue } from "../follow-up";
import { KpiBand } from "@/components/KpiBand";
import { Select } from "@/components/Select";
import { EmptyState } from "@/components/EmptyState";
import { BreakdownChart } from "@/features/reports/components/BreakdownChart";
import type { BreakdownSlice } from "@/features/reports/types";
import { statusPillClass } from "@/core/ui/status-style";
import { formatIsoDateForDisplay, todayIsoDate } from "@/core/dates/add-days";
import { SearchIcon, NextIcon, WarningIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/** A pseudo-status, not a real `leads.status` value — "due a follow-up"
 * spans several real statuses (new/contacted/follow_up/trial), so it can't
 * be one more entry alongside them in the status column; it lives in the
 * same dropdown anyway since that's where a filter belongs, not as a
 * second control. */
const DUE_FOLLOW_UP = "due_follow_up" as const;

const STATUS_OPTIONS: { value: LeadStatus | "all" | typeof DUE_FOLLOW_UP; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: DUE_FOLLOW_UP, label: "Due a follow-up" },
  { value: "new", label: LEAD_STATUS_LABEL.new },
  { value: "contacted", label: LEAD_STATUS_LABEL.contacted },
  { value: "follow_up", label: LEAD_STATUS_LABEL.follow_up },
  { value: "trial", label: LEAD_STATUS_LABEL.trial },
  { value: "converted", label: LEAD_STATUS_LABEL.converted },
  { value: "lost", label: LEAD_STATUS_LABEL.lost },
];

const SOURCE_OPTIONS = [
  { value: "all", label: "All sources" },
  ...Object.entries(LEAD_SOURCE_LABEL).map(([value, label]) => ({ value, label })),
];

function isOverdue(lead: LeadRow, todayIso: string): boolean {
  return (
    Boolean(lead.follow_up_date) &&
    !lead.follow_up_completed_at &&
    lead.follow_up_date! < todayIso &&
    lead.status !== "converted" &&
    lead.status !== "lost"
  );
}

export function LeadsBoard({
  leads,
  summary,
  staff,
  isOwnerOrStaff,
  branchSuffix,
  /** Seeds the status filter from `?status=` (see `/dashboard/leads/page.tsx`)
   * — Overview's lead alerts used to land here with nothing pre-filtered,
   * leaving the owner to hunt through every lead for the one(s) an alert
   * actually meant. This is what closes that gap: the same click now opens
   * the list already narrowed to exactly what the alert counted. */
  initialStatusFilter = "all",
}: {
  leads: LeadRow[];
  summary: LeadSummary;
  staff: { id: string; name: string }[];
  isOwnerOrStaff: boolean;
  branchSuffix: string;
  initialStatusFilter?: LeadStatus | "all" | typeof DUE_FOLLOW_UP;
}) {
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "all" | typeof DUE_FOLLOW_UP>(
    initialStatusFilter,
  );
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const todayIso = todayIsoDate();

  const staffNameById = useMemo(() => new Map(staff.map((s) => [s.id, s.name])), [staff]);

  // A boxed grid (one card per source) doesn't scale — a gym with 10 lead
  // sources would mean 10 cards to scan by eye. The same interactive
  // donut/bar-and-table primitive Financial Reports and Expenses already
  // use for "where did this come from" scales to any source count instead:
  // 3+ sources draw as a ring, fewer fall back to bars, and every source is
  // still reachable via "View as table" regardless of how many there are.
  const sourceSlices: BreakdownSlice[] = useMemo(() => {
    const totalLeads = summary.bySource.reduce((sum, s) => sum + s.total, 0);
    return summary.bySource.map((s) => ({
      key: s.source,
      label: LEAD_SOURCE_LABEL[s.source] ?? s.source,
      amountMinor: s.total,
      count: s.converted,
      share: totalLeads > 0 ? s.total / totalLeads : 0,
    }));
  }, [summary.bySource]);

  const visible = useMemo(() => {
    let list = leads;
    if (statusFilter === DUE_FOLLOW_UP) list = list.filter((l) => isFollowUpDue(l, todayIso));
    else if (statusFilter !== "all") list = list.filter((l) => l.status === statusFilter);
    if (sourceFilter !== "all") list = list.filter((l) => l.source === sourceFilter);
    const trimmed = query.trim().toLowerCase();
    if (trimmed) {
      list = list.filter(
        (l) => l.name.toLowerCase().includes(trimmed) || (l.phone_e164 ?? "").includes(trimmed),
      );
    }
    return list;
  }, [leads, statusFilter, sourceFilter, query, todayIso]);

  if (!isOwnerOrStaff) {
    return (
      <EmptyState title="Owner and staff only" body="Leads are visible to the gym owner and staff." />
    );
  }

  const emptyState = (() => {
    if (leads.length === 0) {
      return { title: "No leads yet", body: "Add your first lead to start tracking potential members." };
    }
    if (query.trim()) {
      return { title: "No leads match your search.", body: null };
    }
    if (sourceFilter !== "all") {
      return { title: `No leads found from ${LEAD_SOURCE_LABEL[sourceFilter as LeadRow["source"]] ?? sourceFilter}.`, body: null };
    }
    if (statusFilter === DUE_FOLLOW_UP) {
      return { title: "Nothing due for a follow-up right now.", body: null };
    }
    if (statusFilter !== "all") {
      return { title: "No leads in this stage.", body: null };
    }
    return { title: "No leads here", body: "Add a lead to get started." };
  })();

  return (
    <div className="flex flex-col gap-5">
      <KpiBand
        heroFill="ink"
        hero={{ label: "Total leads", value: String(summary.total) }}
        items={[
          { label: "Converted", value: String(summary.byStatus.converted) },
          { label: "Lost", value: String(summary.byStatus.lost) },
          { label: "Conversion", value: `${summary.conversionRate}%`, tone: "accent" },
        ]}
      />

      {summary.bySource.length > 0 ? (
        <BreakdownChart
          eyebrow="Leads"
          title="Source performance"
          description="Where leads are coming from, and how many of each have converted."
          slices={sourceSlices}
          formatValue={(v) => `${v} lead${v === 1 ? "" : "s"}`}
          totalLabel="Total leads"
          emptyMessage="No leads recorded yet."
          categoryColumnLabel="Source"
          valueColumnLabel="Leads"
          countColumnLabel="Converted"
          countNoun="converted lead"
        />
      ) : null}

      <div className="flex flex-col gap-2.5 sm:flex-row">
        <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 border-[1.5px] border-line px-3 transition-colors focus-within:border-ink">
          <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search leads by name or phone"
            className="min-h-[42px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
          />
        </label>
        <Select
          options={STATUS_OPTIONS}
          value={statusFilter}
          onChange={(v) => setStatusFilter(v as LeadStatus | "all" | typeof DUE_FOLLOW_UP)}
          className="sm:w-[160px] sm:flex-shrink-0"
          aria-label="Filter by status"
        />
        <Select
          options={SOURCE_OPTIONS}
          value={sourceFilter}
          onChange={setSourceFilter}
          className="sm:w-[170px] sm:flex-shrink-0"
          aria-label="Filter by source"
        />
      </div>

      <div key={statusFilter + sourceFilter + query} className="fade-in flex flex-col gap-2.5">
        {visible.length === 0 ? (
          <EmptyState title={emptyState.title} body={emptyState.body ?? undefined} />
        ) : (
          visible.map((l) => {
            const overdue = isOverdue(l, todayIso);
            return (
              <Link
                key={l.id}
                href={`/dashboard/leads/${l.id}${branchSuffix}`}
                className={`group flex items-center justify-between gap-3 border-[1.5px] p-3 transition-colors hover:border-ink hover:bg-sand/30 ${
                  overdue ? "border-accent/50" : "border-line"
                }`}
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[13px] font-bold">{l.name}</span>
                  <span className="flex flex-wrap items-center gap-x-1 text-[10.5px] text-mute">
                    <span>{LEAD_SOURCE_LABEL[l.source] ?? l.source}</span>
                    {l.assigned_staff_id ? <span>· {staffNameById.get(l.assigned_staff_id) ?? "Unassigned"}</span> : null}
                    {l.follow_up_date ? (
                      overdue ? (
                        <span className="flex items-center gap-0.5 font-bold text-accent">
                          <WarningIcon size={10} aria-hidden />· Follow-up overdue
                        </span>
                      ) : (
                        <span>· Follow-up {formatIsoDateForDisplay(l.follow_up_date)}</span>
                      )
                    ) : null}
                  </span>
                </div>
                <div className="flex flex-shrink-0 items-center gap-2">
                  <span className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(l.status)}`}>
                    {LEAD_STATUS_LABEL[l.status]}
                  </span>
                  <NextIcon
                    size={13}
                    aria-hidden
                    className="flex-shrink-0 text-mute3 transition-transform group-hover:translate-x-0.5 group-hover:text-mute"
                  />
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
