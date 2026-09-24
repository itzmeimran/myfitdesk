"use client";

import { useMemo, useState } from "react";
import type { PlanRow, PlanGroupRow } from "../queries";
import { CreatePlanSheet } from "./CreatePlanSheet";
import { CreateGroupSheet } from "./CreateGroupSheet";
import { GroupActionsMenu } from "./GroupActionsMenu";
import { PlanCard } from "./PlanCard";
import { PageHeader } from "@/components/PageHeader";
import { Select } from "@/components/Select";
import { SearchIcon, CancelIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

type FilterKey = "active" | "archived" | "all";
type GroupFilter = "all" | string;
type SortKey = "name" | "price_asc" | "price_desc" | "duration_asc" | "duration_desc" | "members_desc";

const FILTER_LABELS: Record<FilterKey, string> = {
  active: "Active",
  archived: "Archived",
  all: "All",
};

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "name", label: "Name (A–Z)" },
  { value: "price_asc", label: "Price (low–high)" },
  { value: "price_desc", label: "Price (high–low)" },
  { value: "duration_asc", label: "Duration (short–long)" },
  { value: "duration_desc", label: "Duration (long–short)" },
  { value: "members_desc", label: "Members (most first)" },
];

function comparePlans(a: PlanRow, b: PlanRow, sort: SortKey, usage: Record<string, number>): number {
  switch (sort) {
    case "price_asc":
      return a.list_price_minor - b.list_price_minor;
    case "price_desc":
      return b.list_price_minor - a.list_price_minor;
    case "duration_asc":
      return a.duration_days - b.duration_days;
    case "duration_desc":
      return b.duration_days - a.duration_days;
    case "members_desc":
      return (usage[b.id] ?? 0) - (usage[a.id] ?? 0);
    case "name":
    default:
      return a.name.localeCompare(b.name);
  }
}

/**
 * Search plus one toolbar of the app's shared dropdown (`Select`) — Status,
 * Group and Sort — above the plan list grouped by group.
 * `membership_plans.status` ("active" | "archived") is the only source of
 * truth for the status filter — this only ever filters `plans`, it never
 * re-derives or duplicates that status. All plan data is already loaded by
 * the Server Component page in one query, so every filter/sort/search here
 * runs in memory with no refetch; none of it is a URL param, since nothing
 * else needs to link into a specific view of this screen.
 */
export function PlansBoard({
  plans,
  groups,
  usage,
  isOwner,
}: {
  plans: PlanRow[];
  groups: PlanGroupRow[];
  usage: Record<string, number>;
  isOwner: boolean;
}) {
  const [filter, setFilter] = useState<FilterKey>("active");
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("name");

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

  const hasSearch = search.trim().length > 0;

  // Plans grouped under their own group, in the group list's own order
  // (active-first, default group first, alphabetical), each group's own
  // plans sorted by the chosen sort — a group with nothing left after the
  // status/group/search filters is simply skipped, so narrowing down never
  // shows a wall of empty group headers.
  const sections = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byGroup = new Map<string, PlanRow[]>();
    for (const p of visible) {
      const group = groups.find((g) => g.id === p.group_id);
      const matches = !q || p.name.toLowerCase().includes(q) || Boolean(group?.name.toLowerCase().includes(q));
      if (!matches) continue;
      const list = byGroup.get(p.group_id);
      if (list) list.push(p);
      else byGroup.set(p.group_id, [p]);
    }
    return groups
      .filter((g) => groupFilter === "all" || g.id === groupFilter)
      .map((g) => ({
        group: g,
        plans: [...(byGroup.get(g.id) ?? [])].sort((a, b) => comparePlans(a, b, sort, usage)),
      }))
      .filter((s) => s.plans.length > 0);
  }, [visible, groups, groupFilter, search, sort, usage]);

  const groupOptions = [
    { value: "all", label: "All groups" },
    ...groups.map((g) => ({ value: g.id, label: g.status === "archived" ? `${g.name} (archived)` : g.name })),
  ];

  // The same reusable dropdown (`Select`) that already drives Group and
  // Sort below — one consistent "Status | Group | Sort" toolbar instead of
  // a separate tab strip, with the count folded straight into each label so
  // it stays visible without a second control.
  const statusOptions: { value: FilterKey; label: string }[] = (["active", "archived", "all"] as const).map(
    (key) => ({ value: key, label: `${FILTER_LABELS[key]} (${counts[key]})` }),
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="People"
        title="Plans"
        subtitle={`${plans.length} plan${plans.length === 1 ? "" : "s"} · Create and manage membership plans.`}
        actions={
          isOwner ? (
            <>
              <CreatePlanSheet
                groups={groups}
                defaultGroupId={groupFilter !== "all" ? groupFilter : undefined}
                label="Create plan"
              />
              <CreateGroupSheet onCreated={setGroupFilter} />
            </>
          ) : null
        }
      />

      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
        <label className="flex min-h-[42px] min-w-0 items-center gap-2.5 border-[1.5px] border-line px-3 transition-colors focus-within:border-ink md:max-w-[260px] md:flex-1">
          <SearchIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search plans…"
            aria-label="Search plans by name or group"
            className="min-h-[40px] w-full min-w-0 border-none bg-transparent text-[13px] text-ink outline-none placeholder:text-mute"
          />
          {search ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch("")}
              className="press-scale flex-shrink-0 px-1 leading-none text-mute transition-colors hover:text-ink"
            >
              <CancelIcon size={ICON_SIZE.button} aria-hidden />
            </button>
          ) : null}
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            options={statusOptions}
            value={filter}
            onChange={(v) => setFilter(v as FilterKey)}
            aria-label="Filter plans by status"
            size="compact"
            className="w-[146px] flex-shrink-0"
          />
          {groups.length > 1 ? (
            <Select
              options={groupOptions}
              value={groupFilter}
              onChange={setGroupFilter}
              aria-label="Filter by group"
              size="compact"
              className="w-[150px] flex-shrink-0"
            />
          ) : null}
          <Select
            options={SORT_OPTIONS}
            value={sort}
            onChange={(v) => setSort(v as SortKey)}
            aria-label="Sort plans"
            size="compact"
            className="w-[176px] flex-shrink-0"
          />
        </div>
      </div>

      <div key={filter} className="fade-in flex flex-col gap-6">
        {sections.length === 0 ? (
          <EmptyState
            filter={filter}
            isOwner={isOwner}
            hasSearch={hasSearch}
            groupName={groupFilter !== "all" ? (groups.find((g) => g.id === groupFilter)?.name ?? null) : null}
            groups={groups}
            groupFilter={groupFilter}
          />
        ) : (
          sections.map(({ group, plans: groupPlans }) => {
            const groupMembers = groupPlans.reduce((sum, p) => sum + (usage[p.id] ?? 0), 0);
            return (
              <div key={group.id} className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 border-b-[1.5px] border-line pb-2">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="truncate font-display text-[15px] tracking-[-0.02em]">{group.name}</span>
                    <span className="flex-shrink-0 text-[10.5px] text-mute2">
                      {groupPlans.length} plan{groupPlans.length === 1 ? "" : "s"}
                      {groupMembers > 0
                        ? ` · ${groupMembers} member${groupMembers === 1 ? "" : "s"}`
                        : ""}
                    </span>
                    {group.status === "archived" ? (
                      <span className="flex-shrink-0 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-mute2">
                        archived
                      </span>
                    ) : null}
                  </div>
                  {isOwner ? (
                    <GroupActionsMenu
                      groupId={group.id}
                      name={group.name}
                      status={group.status}
                      isDefault={group.is_default}
                    />
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {groupPlans.map((p) => (
                    <PlanCard key={p.id} plan={p} groups={groups} members={usage[p.id] ?? 0} isOwner={isOwner} />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function EmptyState({
  filter,
  isOwner,
  hasSearch,
  groupName,
  groups,
  groupFilter,
}: {
  filter: FilterKey;
  isOwner: boolean;
  hasSearch: boolean;
  groupName: string | null;
  groups: PlanGroupRow[];
  groupFilter: GroupFilter;
}) {
  const copy = hasSearch
    ? { title: "No plans found", body: "Try a different search." }
    : (() => {
        const scope = groupName ? ` in ${groupName}` : "";
        if (filter === "archived") {
          return { title: "No archived plans", body: `Archived plans${scope} will appear here.` };
        }
        if (filter === "active") {
          return {
            title: `No active plans${scope}`,
            body: isOwner ? "Create a new plan to get started." : "Ask an owner to add a plan.",
          };
        }
        return {
          title: `No plans${scope} yet`,
          body: isOwner ? "Create the first plan to get started." : "Ask an owner to add a plan.",
        };
      })();

  const showCreate = isOwner && !hasSearch && filter !== "archived";

  return (
    <div className="flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
      <span className="font-display text-base">{copy.title}</span>
      <p className="text-[12px] text-mute">{copy.body}</p>
      {showCreate ? (
        <div className="mt-1">
          <CreatePlanSheet groups={groups} defaultGroupId={groupFilter !== "all" ? groupFilter : undefined} />
        </div>
      ) : null}
    </div>
  );
}
