"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

/**
 * Reads/writes the `?branch=` search param that carries active branch scope
 * (plan.md §6.4). A Client Component because layouts don't rerender on
 * navigation and so can't see the current search params (see layout.tsx).
 */
export function BranchSwitcher({ branches }: { branches: Branch[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const current = branches.find((b) => b.id === searchParams.get("branch")) ?? branches[0] ?? null;

  if (!current) {
    return (
      <span className="truncate text-[13px] font-bold tracking-[-0.01em]">No branches yet</span>
    );
  }

  if (branches.length === 1) {
    return <span className="truncate text-[13px] font-bold tracking-[-0.01em]">{current.name}</span>;
  }

  return (
    <select
      value={current.id}
      onChange={(e) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set("branch", e.target.value);
        router.push(`${pathname}?${params.toString()}`);
      }}
      aria-label="Active branch"
      className="max-w-full cursor-pointer truncate border-none bg-transparent text-[13px] font-bold tracking-[-0.01em] text-ink outline-none transition-colors hover:text-accent"
    >
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </select>
  );
}
