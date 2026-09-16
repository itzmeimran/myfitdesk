"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import type { LeadRow, LeadStatus, LeadSummary } from "../queries";
import { KpiBand } from "@/components/KpiBand";
import { SectionHeading } from "@/components/SectionHeading";
import { Select } from "@/components/Select";
import { statusPillClass } from "@/core/ui/status-style";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { SearchIcon, NextIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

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

const SOURCE_OPTIONS = [
  { value: "all", label: "All sources" },
  ...Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label })),
];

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
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {summary.bySource.map((s, i) => (
              <div key={s.source} className="flex items-center justify-between gap-2 border-[1.5px] border-line p-3">
                <span className={`text-[12.5px] font-bold ${i % 2 === 1 ? "text-accent" : ""}`}>
                  {SOURCE_LABEL[s.source] ?? s.source}
                </span>
                <span className="text-[11px] text-mute">
                  {s.total} lead{s.total === 1 ? "" : "s"} → {s.converted} converted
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
            <span className="font-display text-base">No leads here</span>
            <p className="text-[12px] text-mute">Add a lead to get started.</p>
          </div>
        ) : (
          visible.map((l) => (
            <Link
              key={l.id}
              href={`/dashboard/leads/${l.id}${branchSuffix}`}
              className="group flex items-center justify-between gap-3 border-[1.5px] border-line p-3 transition-colors hover:border-ink hover:bg-sand/30"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-bold">{l.name}</span>
                <span className="text-[10.5px] text-mute">
                  {SOURCE_LABEL[l.source] ?? l.source}
                  {l.assigned_staff_id ? ` · ${staffNameById.get(l.assigned_staff_id) ?? "Unassigned"}` : ""}
                  {l.follow_up_date ? ` · Follow-up ${formatIsoDateForDisplay(l.follow_up_date)}` : ""}
                </span>
              </div>
              <div className="flex flex-shrink-0 items-center gap-2">
                <span className={`px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(l.status)}`}>
                  {l.status.replace("_", " ")}
                </span>
                <NextIcon
                  size={13}
                  aria-hidden
                  className="flex-shrink-0 text-mute3 transition-transform group-hover:translate-x-0.5 group-hover:text-mute"
                />
              </div>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}
