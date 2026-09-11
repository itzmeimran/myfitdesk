"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import type { LeadRow, LeadStatus, LeadSummary } from "../queries";
import { AddLeadSheet } from "./AddLeadSheet";
import { statusPillClass } from "@/core/ui/status-style";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";

const STATUS_FILTERS: { key: LeadStatus | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "new", label: "New" },
  { key: "contacted", label: "Contacted" },
  { key: "follow_up", label: "Follow-up" },
  { key: "trial", label: "Trial" },
  { key: "converted", label: "Converted" },
  { key: "lost", label: "Lost" },
];

const SOURCE_LABEL: Record<string, string> = {
  walk_in: "Walk-in",
  instagram: "Instagram",
  facebook: "Facebook",
  website: "Website",
  whatsapp: "WhatsApp",
  referral: "Referral",
  advertisement: "Advertisement",
  other: "Other",
};

export function LeadsBoard({
  leads,
  summary,
  plans,
  staff,
  isOwnerOrStaff,
  branchSuffix,
}: {
  leads: LeadRow[];
  summary: LeadSummary;
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  isOwnerOrStaff: boolean;
  branchSuffix: string;
}) {
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const panelId = useId();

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

  const tiles = [
    { label: "Total leads", value: String(summary.total) },
    { label: "New", value: String(summary.byStatus.new) },
    { label: "Follow-ups", value: String(summary.byStatus.follow_up) },
    { label: "Trials", value: String(summary.byStatus.trial) },
    { label: "Converted", value: String(summary.byStatus.converted) },
    { label: "Lost", value: String(summary.byStatus.lost) },
    { label: "Conversion rate", value: `${summary.conversionRate}%` },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="flex min-h-[92px] flex-col gap-1.5 border-[1.5px] border-line p-3">
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] leading-snug text-mute">{t.label}</span>
            <span className="font-display text-[21px] leading-none tracking-[-0.02em]">{t.value}</span>
          </div>
        ))}
      </div>

      {summary.bySource.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Source performance</span>
          {summary.bySource.map((s) => (
            <div key={s.source} className="flex items-center justify-between text-[11.5px]">
              <span className="font-bold">{SOURCE_LABEL[s.source] ?? s.source}</span>
              <span className="text-mute">
                {s.total} leads → {s.converted} converted
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search leads by name or phone…"
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

      <select
        value={sourceFilter}
        onChange={(e) => setSourceFilter(e.target.value)}
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[12.5px] outline-none focus:border-ink"
      >
        <option value="all">All sources</option>
        {Object.entries(SOURCE_LABEL).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>

      <div role="tablist" aria-label="Filter leads by status" className="flex flex-wrap border-[1.5px] border-line">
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
              className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 border-l-[1.5px] border-line px-1.5 text-[10.5px] font-bold first:border-l-0 ${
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
            <span className="font-display text-base">No leads here</span>
            <p className="text-[12px] text-mute">Add a lead to get started.</p>
          </div>
        ) : (
          visible.map((l) => (
            <Link
              key={l.id}
              href={`/dashboard/leads/${l.id}${branchSuffix}`}
              className="flex items-center justify-between gap-3 border-[1.5px] border-line p-3 transition hover:border-ink"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{l.name}</span>
                <span className="text-[10.5px] text-mute">
                  {SOURCE_LABEL[l.source] ?? l.source}
                  {l.assigned_staff_id ? ` · ${staffNameById.get(l.assigned_staff_id) ?? "Unassigned"}` : ""}
                  {l.follow_up_date ? ` · Follow-up ${formatIsoDateForDisplay(l.follow_up_date)}` : ""}
                </span>
              </div>
              <span className={`flex-shrink-0 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(l.status)}`}>
                {l.status.replace("_", " ")}
              </span>
            </Link>
          ))
        )}
      </div>

      <AddLeadSheet plans={plans} staff={staff} />
    </div>
  );
}
