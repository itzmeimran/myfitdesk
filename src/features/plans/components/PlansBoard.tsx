"use client";

import { useId, useMemo, useRef, useState } from "react";
import type { PlanRow, PlanGroupRow } from "../queries";
import { archivePlan, unarchivePlan } from "../actions";
import { CreatePlanSheet } from "./CreatePlanSheet";
import { EditPlanSheet } from "./EditPlanSheet";
import { CreateGroupSheet } from "./CreateGroupSheet";
import { EditGroupSheet } from "./EditGroupSheet";
import { GroupChips, type GroupFilter } from "./GroupChips";
import { SubmitButton } from "@/components/SubmitButton";
import { ArchiveIcon, UnarchiveIcon } from "@/core/ui/icons";
import { statusPillClass } from "@/core/ui/status-style";
import { BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import { formatMinor } from "@/core/money/format";

type FilterKey = "active" | "archived" | "all";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "archived", label: "Archived" },
  { key: "all", label: "All" },
];

/**
 * Active/Archived/All tabs above the plan list, plus the list itself.
 * `membership_plans.status` ("active" | "archived") is the only source of
 * truth here — this only ever filters `plans`, it never re-derives or
 * duplicates that status. All plan data is already loaded by the Server
 * Component page in one query, so switching tabs filters in memory with no
 * refetch; the selected tab is local state, not a URL param, since nothing
 * else needs to link into a specific tab.
 */
export function PlansBoard({
  plans,
  groups,
  usage,
  totalOnAPlan,
  isOwner,
}: {
  plans: PlanRow[];
  groups: PlanGroupRow[];
  usage: Record<string, number>;
  totalOnAPlan: number;
  isOwner: boolean;
}) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelId = useId();

  const counts = useMemo(() => {
    let active = 0;
    let archived = 0;
    for (const p of plans) {
      if (p.status === "archived") archived += 1;
      else active += 1;
    }
    return { active, archived, all: plans.length };
  }, [plans]);

  const visible = useMemo(() => {
    if (filter === "active") return plans.filter((p) => p.status !== "archived");
    if (filter === "archived") return plans.filter((p) => p.status === "archived");
    return plans;
  }, [plans, filter]);

  // Plans grouped under their own group, in the group list's own order
  // (active-first, default group first, alphabetical) — a group with no
  // plans in the current status filter is simply skipped, so switching to
  // "Archived" doesn't show a wall of empty group headers.
  const sections = useMemo(() => {
    const byGroup = new Map<string, PlanRow[]>();
    for (const p of visible) {
      const list = byGroup.get(p.group_id);
      if (list) list.push(p);
      else byGroup.set(p.group_id, [p]);
    }
    return groups
      .filter((g) => groupFilter === "all" || g.id === groupFilter)
      .map((g) => ({ group: g, plans: byGroup.get(g.id) ?? [] }))
      .filter((s) => s.plans.length > 0);
  }, [visible, groups, groupFilter]);

  function focusTab(index: number) {
    const wrapped = (index + FILTERS.length) % FILTERS.length;
    setFilter(FILTERS[wrapped].key);
    tabRefs.current[wrapped]?.focus();
  }

  function onTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusTab(index + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusTab(index - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusTab(0);
    } else if (e.key === "End") {
      e.preventDefault();
      focusTab(FILTERS.length - 1);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          {visible.length} plan{visible.length === 1 ? "" : "s"}
        </span>
      </div>

      <div role="tablist" aria-label="Filter plans by status" className="flex border-[1.5px] border-line">
        {FILTERS.map((f, i) => {
          const selected = filter === f.key;
          return (
            <button
              key={f.key}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              role="tab"
              type="button"
              id={`plans-tab-${f.key}`}
              aria-selected={selected}
              aria-controls={`plans-panel-${panelId}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setFilter(f.key)}
              onKeyDown={(e) => onTabKeyDown(e, i)}
              className={`flex min-h-[44px] flex-1 items-center justify-center gap-1.5 px-2 text-[11.5px] font-bold transition-colors active:scale-[0.97] ${
                i > 0 ? "border-l-[1.5px] border-line" : ""
              } ${
                selected
                  ? "bg-ink text-paper"
                  : "text-mute hover:bg-sand hover:text-ink focus-visible:bg-sand focus-visible:text-ink"
              }`}
            >
              {f.label}
              <span className={selected ? "text-paper/70" : "text-mute2"}>{counts[f.key]}</span>
            </button>
          );
        })}
      </div>

      {groups.length > 1 ? (
        <GroupChips groups={groups} selected={groupFilter} onSelect={setGroupFilter} isOwner={isOwner} />
      ) : null}

      <div
        id={`plans-panel-${panelId}`}
        role="tabpanel"
        aria-labelledby={`plans-tab-${filter}`}
        tabIndex={-1}
        key={filter}
        className="fade-in flex flex-col gap-6"
      >
        {sections.length === 0 ? (
          <EmptyState
            filter={filter}
            isOwner={isOwner}
            groupName={groupFilter !== "all" ? (groups.find((g) => g.id === groupFilter)?.name ?? null) : null}
          />
        ) : (
          sections.map(({ group, plans: groupPlans }) => (
            <div key={group.id} className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 border-b-[1.5px] border-line pb-2">
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-[15px] tracking-[-0.02em]">{group.name}</span>
                  <span className="text-[10.5px] text-mute2">
                    {groupPlans.length} plan{groupPlans.length === 1 ? "" : "s"}
                  </span>
                  {group.status === "archived" ? (
                    <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-mute2">
                      archived
                    </span>
                  ) : null}
                </div>
                {isOwner ? (
                  <EditGroupSheet
                    groupId={group.id}
                    name={group.name}
                    status={group.status}
                    isDefault={group.is_default}
                  />
                ) : null}
              </div>

              <div className="flex flex-col gap-3 md:grid md:grid-cols-2">
                {groupPlans.map((p) => {
                  const members = usage[p.id] ?? 0;
                  const share = totalOnAPlan > 0 ? Math.round((members / totalOnAPlan) * 100) : 0;
                  const archived = p.status === "archived";
                  return (
                    <div
                      key={p.id}
                      className={`flex flex-col gap-2.5 border-[1.5px] border-line p-3.5 ${
                        archived ? "opacity-70" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate text-[13px] font-bold">{p.name}</span>
                          <span className="text-[10.5px] text-mute">
                            {p.duration_days} days · {formatMinor(p.list_price_minor, p.currency)}
                          </span>
                        </div>
                        <span
                          className={`flex flex-shrink-0 items-center gap-1 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.1em] ${statusPillClass(p.status)}`}
                        >
                          {archived ? <ArchiveIcon size={10} aria-hidden /> : null}
                          {p.status}
                        </span>
                      </div>
                      {isOwner ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <EditPlanSheet
                            planId={p.id}
                            groups={groups}
                            groupId={p.group_id}
                            name={p.name}
                            durationDays={p.duration_days}
                            priceRupees={(p.list_price_minor / 100).toFixed(2)}
                            gstEnabled={p.gst_enabled}
                            gstPercent={p.gst_percent !== null ? String(p.gst_percent) : ""}
                          />
                          {archived ? (
                            <form action={unarchivePlan}>
                              <input type="hidden" name="planId" value={p.id} />
                              <SubmitButton
                                icon={UnarchiveIcon}
                                pendingLabel="Unarchiving…"
                                className={`${BTN_SECONDARY_SM} hover:border-accent hover:text-accent`}
                              >
                                Unarchive
                              </SubmitButton>
                            </form>
                          ) : (
                            <form action={archivePlan}>
                              <input type="hidden" name="planId" value={p.id} />
                              <SubmitButton
                                icon={ArchiveIcon}
                                pendingLabel="Archiving…"
                                className={`${BTN_SECONDARY_SM} hover:border-accent hover:text-accent`}
                              >
                                Archive
                              </SubmitButton>
                            </form>
                          )}
                        </div>
                      ) : null}
                      <div className={`flex h-1.5 ${archived ? "bg-line" : "bg-sand"}`}>
                        <span className={archived ? "bg-mute3" : "bg-ink"} style={{ width: `${share}%` }} />
                      </div>
                      <span className="text-[10.5px] text-mute">
                        {members} member{members === 1 ? "" : "s"} on this plan
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {isOwner ? (
        <div className="flex flex-wrap gap-2">
          <CreatePlanSheet groups={groups} defaultGroupId={groupFilter !== "all" ? groupFilter : undefined} />
          <CreateGroupSheet onCreated={setGroupFilter} />
        </div>
      ) : null}
    </div>
  );
}

function EmptyState({
  filter,
  isOwner,
  groupName,
}: {
  filter: FilterKey;
  isOwner: boolean;
  groupName: string | null;
}) {
  const scope = groupName ? ` in ${groupName}` : "";
  const copy =
    filter === "archived"
      ? { title: "No archived plans", body: `Archived plans${scope} will appear here.` }
      : filter === "active"
        ? {
            title: `No active plans${scope}`,
            body: isOwner ? "Create a new plan to get started." : "Ask an owner to add a plan.",
          }
        : {
            title: `No plans${scope} yet`,
            body: isOwner ? "Create the first plan below." : "Ask an owner to add a plan.",
          };

  return (
    <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
      <span className="font-display text-base">{copy.title}</span>
      <p className="text-[12px] text-mute">{copy.body}</p>
    </div>
  );
}
