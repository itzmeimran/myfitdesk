"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Sheet } from "@/components/Sheet";
import { OrgBadge } from "@/components/OrgBadge";
import type { Database } from "@/core/db/database.types";
import { getBranchSwitchStats } from "@/features/branches/actions-stats";
import { BranchesIcon, ConfirmIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

type Branch = Database["public"]["Tables"]["branches"]["Row"];
type BranchStat = { active: number; expiring: number };

/**
 * The header's org badge + branch name + chevron, all one tap target that
 * opens the design's "Switch branch" sheet (rather than the plain <select>
 * this used to be). Reads/writes the `?branch=` search param that carries
 * active branch scope (plan.md §6.4) — a Client Component because layouts
 * don't rerender on navigation and so can't see the current search params.
 */
export function BranchSwitchSheet({
  organizationName,
  organizationLogoUrl,
  branches,
}: {
  organizationName: string;
  organizationLogoUrl?: string | null;
  branches: Branch[];
}) {
  const [open, setOpen] = useState(false);
  // Per-branch counts are fetched when the sheet is first opened, not
  // handed down from the layout — see getBranchSwitchStats for why. Until
  // they arrive the rows render without the count line rather than
  // blocking the sheet from opening.
  const [stats, setStats] = useState<Map<string, BranchStat>>(new Map());
  const [statsLoaded, setStatsLoaded] = useState(false);

  useEffect(() => {
    if (!open || statsLoaded) return;
    let cancelled = false;
    void getBranchSwitchStats().then((rows) => {
      if (cancelled) return;
      setStats(new Map(rows.map((r) => [r.id, { active: r.active, expiring: r.expiring }])));
      setStatsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [open, statsLoaded]);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = branches.find((b) => b.id === searchParams.get("branch")) ?? branches[0] ?? null;

  const badge = (
    <OrgBadge
      logoUrl={organizationLogoUrl ?? null}
      name={organizationName}
      className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center bg-ink text-[10.5px] font-bold text-hi"
    />
  );

  if (!current) {
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {badge}
        <span className="truncate text-[13px] font-bold tracking-[-0.01em]">No branches yet</span>
      </span>
    );
  }

  if (branches.length === 1) {
    return (
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {badge}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[9.5px] font-bold uppercase tracking-[0.13em] text-mute">
            {organizationName}
          </span>
          <span className="truncate text-[13px] font-bold tracking-[-0.01em]">{current.name}</span>
        </span>
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-w-0 flex-1 items-center gap-2 bg-transparent text-left"
      >
        {badge}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[9.5px] font-bold uppercase tracking-[0.13em] text-mute">
            {organizationName}
          </span>
          <span className="truncate text-[13px] font-bold tracking-[-0.01em]">{current.name}</span>
        </span>
        <BranchesIcon size={ICON_SIZE.button} className="flex-shrink-0 text-accent" aria-hidden />
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Switch branch" title={organizationName}>
        <div className="flex flex-col gap-1.5">
          {branches.map((b) => {
            const active = b.id === current.id;
            const isSwitchingToThis = isPending && switchingTo === b.id;
            const s = stats.get(b.id);
            return (
              <button
                key={b.id}
                type="button"
                disabled={isPending}
                onClick={() => {
                  const params = new URLSearchParams(searchParams.toString());
                  params.set("branch", b.id);
                  setSwitchingTo(b.id);
                  // Closing the sheet is part of the same transition as the
                  // navigation — React keeps showing the sheet (with this
                  // row's "Switching…" state) until the new branch's data is
                  // actually ready, then commits both changes together,
                  // rather than the sheet vanishing immediately into a blank
                  // page while data loads.
                  startTransition(() => {
                    router.push(`${pathname}?${params.toString()}`);
                    setOpen(false);
                  });
                }}
                className={`press-scale flex items-center justify-between gap-3 border-[1.5px] px-3.5 py-3 text-left disabled:pointer-events-none disabled:opacity-60 ${
                  active ? "border-ink bg-ink text-paper" : "border-line bg-transparent text-ink"
                }`}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-[13px] font-bold">
                    {isSwitchingToThis ? "Switching…" : b.name}
                  </span>
                  {s ? (
                    <span className={`text-[10.5px] ${active ? "text-mute3" : "text-mute"}`}>
                      {s.active} active · {s.expiring} expiring
                    </span>
                  ) : null}
                </span>
                {isSwitchingToThis ? (
                  <SpinnerIcon size={ICON_SIZE.button} className="flex-shrink-0 animate-spin" aria-hidden />
                ) : active ? (
                  <ConfirmIcon size={ICON_SIZE.button} className="flex-shrink-0" aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>
      </Sheet>
    </>
  );
}
