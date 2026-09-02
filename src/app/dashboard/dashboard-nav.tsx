"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { NAV_ITEMS } from "./nav-items";

/**
 * Carries the `?branch=` search param across nav clicks so the active branch
 * (plan.md §6.4) survives moving between screens. A Client Component for the
 * same reason as BranchSwitcher: layouts can't read search params.
 */
export function DashboardNav() {
  const searchParams = useSearchParams();
  const branch = searchParams.get("branch");
  const suffix = branch ? `?branch=${encodeURIComponent(branch)}` : "";

  return (
    <nav className="flex border-b border-line bg-paper px-4">
      {NAV_ITEMS.map((item) => (
        <Link
          key={item.href}
          href={`${item.href}${suffix}`}
          className="border-b-2 border-transparent px-3 py-3 text-[11.5px] font-bold uppercase tracking-[0.08em] text-mute transition-colors hover:border-ink hover:text-ink"
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
