"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import type { LeadRow, LeadStatus, LeadSummary } from "../queries";
import { LEAD_STATUS_LABEL, LEAD_SOURCE_LABEL } from "../labels";
import { KpiBand } from "@/components/KpiBand";
import { SectionHeading } from "@/components/SectionHeading";
import { Select } from "@/components/Select";
import { statusPillClass } from "@/core/ui/status-style";
import { formatIsoDateForDisplay, todayIsoDate } from "@/core/dates/add-days";
import { SearchIcon, NextIcon, WarningIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

const STATUS_FILTERS: { key: LeadStatus | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "new", label: LEAD_STATUS_LABEL.new },
  { key: "contacted", label: LEAD_STATUS_LABEL.contacted },
  { key: "follow_up", label: LEAD_STATUS_LABEL.follow_up },
  { key: "trial", label: LEAD_STATUS_LABEL.trial },
  { key: "converted", label: LEAD_STATUS_LABEL.converted },
  { key: "lost", label: LEAD_STATUS_LABEL.lost },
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
}: {
  leads: LeadRow[];
  summary: LeadSummary;
  staff: { id: string; name: string }[];
  isOwnerOrStaff: boolean;
  branchSuffix: string;
}) {
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const panelId = useId();
  const todayIso = todayIsoDate();

  const staffNameById = useMemo(() => new Map(staff.map((s) => [s.id, s.name])), [staff]);

  const visible = useMemo(() => {
    let list = leads;
    if (statusFilter !== "all") list = list.filter((l) => l.status === statusFilter);
    if (sourceFilter !== "all") list = list.filter((l) => l.source === sourceFilter);
    const trimmed = query.trim().toLowerCase();
    if (trimmed) {
      list = list.filter(
        (l) => l.name.toLowerCase().includes(trimmed) || (l.phone_e164 ?? "").includes(trimmed),
      );
    }
    return list;
  }, [leads, statusFilter, sourceFilter, query]);

  if (!isOwnerOrStaff) {
    return (
      <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
        <span className="font-display text-base">Owner and staff only</span>
        <p className="text-[12px] text-mute">Leads are visible to the gym owner and staff.</p>
      </div>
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
        <div className="flex flex-col gap-2.5">
          <SectionHeading label="Source performance" />
          <div className={`grid grid-cols-1 gap-2.5 ${summary.bySource.length > 1 ? "sm:grid-cols-2" : ""}`}>
            {summary.bySource.map((s, i) => (
              <div key={s.source} className="flex items-center justify-between gap-3 border-[1.5px] border-line p-3">
                <span className="min-w-0 truncate text-[12.5px] font-bold">
                  {LEAD_SOURCE_LABEL[s.source] ?? s.source}
                </span>
                <span className="flex flex-shrink-0 items-baseline gap-2 text-[11px] text-mute">
                  <span>
                    {s.total} lead{s.total === 1 ? "" : "s"} → {s.converted} converted
                  </span>
                  <span className={`font-bold ${i % 2 === 1 ? "text-accent" : "text-ink"}`}>{s.conversionRate}%</span>
                </span>
              </div>
            ))}
          </div>
        </div>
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
          options={SOURCE_OPTIONS}
          value={sourceFilter}
          onChange={setSourceFilter}
          className="sm:w-[170px] sm:flex-shrink-0"
          aria-label="Filter by source"
        />
      </div>

      <div role="tablist" aria-label="Filter leads by status" className="flex overflow-x-auto border-[1.5px] border-line">
        {STATUS_FILTERS.map((f) => {
          const selected = statusFilter === f.key;
          const count = f.key === "all" ? summary.total : summary.byStatus[f.key];
          return (
            <button
              key={f.key}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={`leads-panel-${panelId}`}
              onClick={() => setStatusFilter(f.key)}
              className={`flex min-h-[42px] flex-1 flex-shrink-0 items-center justify-center gap-1.5 border-l-[1.5px] border-line px-2 text-[10.5px] font-bold transition-colors first:border-l-0 ${
                selected ? "bg-ink text-paper" : "text-mute hover:bg-sand hover:text-ink"
              }`}
            >
              {f.label}
              <span className={selected ? "text-paper/70" : "text-mute2"}>{count}</span>
            </button>
          );
        })}
      </div>

      <div id={`leads-panel-${panelId}`} key={statusFilter + sourceFilter + query} className="fade-in flex flex-col gap-2.5">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
            <span className="font-display text-base">{emptyState.title}</span>
            {emptyState.body ? <p className="text-[12px] text-mute">{emptyState.body}</p> : null}
          </div>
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
