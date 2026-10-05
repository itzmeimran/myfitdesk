"use client";

import { Button } from "@/components/Button";
import { useMemo, useState } from "react";
import { FilterTabs } from "@/components/Tabs";
import { EmptyState } from "@/components/EmptyState";
import { Highlight } from "@/components/Highlight";
import { CancelIcon, DoubleCheckIcon, SearchIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { BroadcastMember } from "@/features/communications/queries";
import { INPUT_CLASS } from "./WorkspaceSection";

type StatusFilter = "all" | "Active" | "Expiring" | "Expired";

const STATUS_LABEL: Record<string, string> = {
  Active: "Active",
  Expiring: "Expiring soon",
  Expired: "Expired",
  Frozen: "Frozen",
  "No plan": "No plan",
};

/** "2026-10-07" → "7 Oct". The date is a plain calendar day, so format it in UTC. */
function formatStartDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
}

/** "+919876543210" →"+91 98765 43210"; anything else is shown as stored. */
function formatPhone(phone: string): string {
  const match = /^\+91(\d{5})(\d{5})$/.exec(phone);
  return match ? `+91 ${match[1]} ${match[2]}` : phone;
}

/** Whether WhatsApp can reach this member at all. */
export function isReachable(member: BroadcastMember): boolean {
  return Boolean(member.phone) && !member.optedOut;
}

/**
 * Search, filter and tick members for an audience. Members who can't be
 * messaged (no number, or opted out) can still be ticked — an audience is a
 * saved list and a number may be added later — but they are tagged, and
 * "Select all" skips them so a bulk tick never adds people who can't receive.
 */
export function AudienceMemberPicker({
  members,
  truncated,
  selected,
  onChange,
}: {
  members: BroadcastMember[];
  truncated: boolean;
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");

  const counts = useMemo(() => {
    const result = { all: members.length, Active: 0, Expiring: 0, Expired: 0 };
    for (const member of members) {
      if (member.status === "Active") result.Active += 1;
      else if (member.status === "Expiring") result.Expiring += 1;
      else if (member.status === "Expired") result.Expired += 1;
    }
    return result;
  }, [members]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return members.filter((member) => {
      if (filter !== "all" && member.status !== filter) return false;
      if (!query) return true;
      return member.name.toLowerCase().includes(query) || (member.phone ?? "").replace(/\s/g, "").includes(query.replace(/\s/g, ""));
    });
  }, [members, search, filter]);

  const selectableVisible = visible.filter(isReachable);
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((m) => selected.has(m.id));

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  }

  function selectAllVisible() {
    const next = new Set(selected);
    for (const member of selectableVisible) next.add(member.id);
    onChange(next);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p aria-live="polite" className="text-[13px] font-bold">
          {selected.size.toLocaleString("en-IN")} selected
        </p>
        <div className="flex items-center gap-4 text-[12px] font-bold">
          <Button
            variant="text"
            size="sm"
            icon={DoubleCheckIcon}
            onClick={selectAllVisible}
            disabled={selectableVisible.length === 0 || allVisibleSelected}
          >
            Select all{filter !== "all" || search.trim() ? ` shown (${selectableVisible.length})` : ` (${selectableVisible.length})`}
          </Button>
          <Button variant="text" size="sm" icon={CancelIcon} onClick={() => onChange(new Set())} disabled={selected.size === 0}>
            Clear
          </Button>
        </div>
      </div>

      <div className="relative">
        <SearchIcon size={ICON_SIZE.button} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute2" />
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name or number"
          aria-label="Search members"
          autoComplete="off"
          className={`${INPUT_CLASS} pl-9 pr-10 [&::-webkit-search-cancel-button]:hidden`}
        />
        {search ? (
          <button
            type="button"
            onClick={() => setSearch("")}
            aria-label="Clear search"
            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-mute hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
          >
            <CancelIcon size={ICON_SIZE.button} aria-hidden />
          </button>
        ) : null}
      </div>

      <FilterTabs<StatusFilter>
        ariaLabel="Filter members by membership"
        value={filter}
        onChange={setFilter}
        items={[
          { value: "all", label: "All", count: counts.all },
          { value: "Active", label: "Active", count: counts.Active },
          { value: "Expiring", label: "Expiring", count: counts.Expiring },
          { value: "Expired", label: "Expired", count: counts.Expired },
        ]}
      />

      {visible.length === 0 ? (
        <EmptyState
          padding="sm"
          title={members.length === 0 ? "No active members yet" : "No members found"}
          body={members.length === 0 ? "Add members to this branch to build an audience." : "Try a different search or filter."}
        />
      ) : (
        <ul className="max-h-[22rem] divide-y divide-line overflow-y-auto overscroll-contain border-[1.5px] border-line" aria-label="Members">
          {visible.map((member) => {
            const checked = selected.has(member.id);
            const reachable = isReachable(member);
            return (
              <li key={member.id}>
                <label
                  className={`flex min-h-[52px] cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-sand/60 focus-within:bg-sand/60 ${
                    checked ? "bg-sand/40" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(member.id)}
                    className="h-[17px] w-[17px] flex-shrink-0 cursor-pointer accent-accent"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] font-semibold">
                      <Highlight text={member.name} query={search} />
                    </span>
                    <span className="truncate text-[11px] text-mute">
                      {member.phone ? formatPhone(member.phone) : "No mobile number"}
                    </span>
                  </span>
                  <span className="flex flex-shrink-0 flex-col items-end gap-0.5 text-right">
                    <span className="text-[11px] font-semibold text-mute">{member.startsOn ? `Starts ${formatStartDate(member.startsOn)}` : (STATUS_LABEL[member.status] ?? member.status)}</span>
                    {!reachable ? (
                      <span className="text-[10px] font-bold text-accent">
                        {member.optedOut ? "Opted out" : "Can't receive WhatsApp"}
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {truncated ? (
        <p className="text-[11px] text-mute">Showing the first {members.length.toLocaleString("en-IN")} active members on this branch.</p>
      ) : null}
    </div>
  );
}
