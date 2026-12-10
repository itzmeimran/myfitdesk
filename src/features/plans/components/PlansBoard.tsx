"use client";

import { useMemo, useState } from "react";
import type { PlanRow, PlanGroupRow, PlanGroupAccessWindowRow } from "../queries";
import { CreatePlanSheet } from "./CreatePlanSheet";
import { CreateGroupSheet } from "./CreateGroupSheet";
import { GroupActionsMenu } from "./GroupActionsMenu";
import { AddPlanTile } from "./AddPlanTile";
import { PlanCard } from "./PlanCard";
import { PageHeader } from "@/components/PageHeader";
import { Select } from "@/components/Select";
import { FilterTabs } from "@/components/Tabs";
import { SearchIcon, CancelIcon, FilterIcon, SortIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { planTotalMinor } from "../pricing";

type FilterKey = "active" | "archived" | "all";
type GroupFilter = "all" | string;
type SortKey = "name" | "price_asc" | "price_desc" | "duration_asc" | "duration_desc" | "members_desc";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "name", label: "Name A–Z" },
  { value: "price_asc", label: "Price low–high" },
  { value: "price_desc", label: "Price high–low" },
  { value: "duration_asc", label: "Duration short–long" },
  { value: "duration_desc", label: "Duration long–short" },
  { value: "members_desc", label: "Most members" },
];

function comparePlans(a: PlanRow, b: PlanRow, sort: SortKey, usage: Record<string, number>, gstDefaultPercent: number | null): number {
  const price = (p: PlanRow) => planTotalMinor(p.list_price_minor, p.gst_enabled, p.gst_percent, gstDefaultPercent);
  switch (sort) {
    case "price_asc":
      return price(a) - price(b);
    case "price_desc":
      return price(b) - price(a);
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

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Header, one toolbar (search · status tabs · group · sort), then the plans
 * grouped under their group.
 *
 * `membership_plans.status` ("active" | "archived") is the only source of
 * truth for the status filter — this only ever filters `plans`, it never
 * re-derives that status. All plan data is loaded by the Server Component page
 * in one query, so every filter/sort/search here runs in memory with no
 * refetch; none of it is a URL param, since nothing else links into a view of
 * this screen.
 *
 * The card grid is `auto-fill` rather than breakpoint columns: the dashboard
 * content column is a different width at every breakpoint (the sidebar takes
 * 240px from `md`), so "as many 220px+ columns as fit" is the one rule that
 * holds on a phone, a tablet beside the sidebar and a wide desktop alike.
 */
export function PlansBoard({
  plans,
  groups,
  accessWindows,
  usage,
  isOwner,
  gstDefaultPercent,
}: {
  plans: PlanRow[];
  groups: PlanGroupRow[];
  accessWindows: PlanGroupAccessWindowRow[];
  usage: Record<string, number>;
  isOwner: boolean;
  gstDefaultPercent: number | null;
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
  // (active-first, default group first, alphabetical), each group's plans
  // sorted by the chosen sort. A group left empty by the status/group/search
  // filters is skipped, so narrowing down never shows a wall of empty headers.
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
        plans: [...(byGroup.get(g.id) ?? [])].sort((a, b) => comparePlans(a, b, sort, usage, gstDefaultPercent)),
      }))
      .filter((s) => s.plans.length > 0);
  }, [visible, groups, groupFilter, search, sort, usage, gstDefaultPercent]);

  const groupOptions = [
    { value: "all", label: "All groups" },
    ...groups.map((g) => ({ value: g.id, label: g.status === "archived" ? `${g.name} (archived)` : g.name })),
  ];

  const groupsWithPlans = new Set(plans.map((p) => p.group_id)).size;
  // One active term per member per group, so a group's own total is exact —
  // but a member in two groups holds two memberships, so this headline counts
  // memberships rather than distinct people.
  const memberships = plans.reduce((sum, p) => sum + (usage[p.id] ?? 0), 0);

  const showAddTile = isOwner && filter !== "archived" && !hasSearch;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="People"
        title="Plans"
        subtitle={`${plural(plans.length, "plan")} across ${plural(groupsWithPlans, "group")} · ${plural(memberships, "active membership")}`}
        actions={
          isOwner ? (
            <>
              <CreateGroupSheet onCreated={setGroupFilter} />
              <CreatePlanSheet
                groups={groups}
                gstDefaultPercent={gstDefaultPercent}
                defaultGroupId={groupFilter !== "all" ? groupFilter : undefined}
              />
            </>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <label className="flex min-h-[42px] min-w-0 items-center gap-2.5 border-[1.5px] border-line bg-paper px-3 transition-colors focus-within:border-ink sm:w-auto sm:min-w-[200px] sm:flex-1 w-full">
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

        <FilterTabs<FilterKey>
          ariaLabel="Filter plans by status"
          value={filter}
          onChange={setFilter}
          items={[
            { value: "active", label: "Active", count: counts.active },
            { value: "archived", label: "Archived", count: counts.archived },
            { value: "all", label: "All", count: counts.all },
          ]}
          className="w-full sm:w-auto sm:flex-shrink-0"
        />

        <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          {groups.length > 1 ? (
            <Select
              options={groupOptions}
              value={groupFilter}
              onChange={setGroupFilter}
              aria-label="Filter by group"
              icon={FilterIcon}
              size="compact"
              className="min-w-0 flex-1 sm:w-[150px] sm:flex-none"
            />
          ) : null}
          <Select
            options={SORT_OPTIONS}
            value={sort}
            onChange={(v) => setSort(v as SortKey)}
            aria-label="Sort plans"
            icon={SortIcon}
            size="compact"
            className="min-w-0 flex-1 sm:w-[160px] sm:flex-none"
          />
        </div>
      </div>

      <div key={filter} className="fade-in flex flex-col gap-8">
        {sections.length === 0 ? (
          <EmptyState
            filter={filter}
            isOwner={isOwner}
            hasSearch={hasSearch}
            groupName={groupFilter !== "all" ? (groups.find((g) => g.id === groupFilter)?.name ?? null) : null}
            groups={groups}
            groupFilter={groupFilter}
            gstDefaultPercent={gstDefaultPercent}
          />
        ) : (
          sections.map(({ group, plans: groupPlans }) => {
            const groupMembers = groupPlans.reduce((sum, p) => sum + (usage[p.id] ?? 0), 0);
            return (
              <section key={group.id} aria-label={group.name} className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <h2 className="min-w-0 truncate font-display text-[17px] tracking-[-0.02em]">{group.name}</h2>
                  <span className="flex-shrink-0 text-[11px] text-mute2">
                    {plural(groupPlans.length, "plan")}
                    {groupMembers > 0 ? ` · ${plural(groupMembers, "member")}` : ""}
                  </span>
                  {group.status === "archived" ? (
                    <span className="flex-shrink-0 bg-sand px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-mute2">
                      archived
                    </span>
                  ) : null}
                  {group.access_mode === "scheduled" ? (
                    <span className="flex-shrink-0 border border-line px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-mute">
                      Scheduled entry
                    </span>
                  ) : null}
                  <span aria-hidden className="h-px min-w-4 flex-1 bg-line" />
                  {isOwner ? (
                    <GroupActionsMenu
                      group={group}
                      accessWindows={accessWindows.filter((window) => window.group_id === group.id)}
                    />
                  ) : null}
                </div>

                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-3">
                  {groupPlans.map((p, i) => (
                    <PlanCard
                      key={p.id}
                      index={i}
                      plan={p}
                      groups={groups}
                      members={usage[p.id] ?? 0}
                      isOwner={isOwner}
                      gstDefaultPercent={gstDefaultPercent}
                    />
                  ))}
                  {showAddTile && group.status === "active" ? (
                    <AddPlanTile group={group} groups={groups} gstDefaultPercent={gstDefaultPercent} />
                  ) : null}
                </div>
              </section>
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
  gstDefaultPercent,
}: {
  filter: FilterKey;
  isOwner: boolean;
  hasSearch: boolean;
  groupName: string | null;
  groups: PlanGroupRow[];
  groupFilter: GroupFilter;
  gstDefaultPercent: number | null;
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
    <div className="flex flex-col items-center gap-3 border-[1.5px] border-dashed border-line px-6 py-14 text-center">
      <span className="font-display text-base">{copy.title}</span>
      <p className="text-[12px] text-mute">{copy.body}</p>
      {showCreate ? (
        <div className="mt-1">
          <CreatePlanSheet
            groups={groups}
            gstDefaultPercent={gstDefaultPercent}
            defaultGroupId={groupFilter !== "all" ? groupFilter : undefined}
          />
        </div>
      ) : null}
    </div>
  );
}
