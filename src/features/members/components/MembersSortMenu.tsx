"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "@/components/Select";

const SORT_OPTIONS = [
  { value: "newest", label: "Newest added" },
  { value: "oldest", label: "Oldest added" },
  { value: "name_asc", label: "Name A–Z" },
  { value: "name_desc", label: "Name Z–A" },
  { value: "expiring_soon", label: "Expiring soon" },
  { value: "recently_expired", label: "Recently expired" },
] as const;

/** The "Sort" dropdown — a thin wrapper around the app's one shared
 * dropdown (`Select`), not a second bespoke popover. Writes straight to
 * `?sort=` on pick, since a single-choice control doesn't need the Filters
 * popover's stage-then-Apply step. "Newest added" (the default) clears the
 * param entirely rather than writing `sort=newest`, so a plain
 * `/dashboard/members` link never looks like it has a sort applied. */
export function MembersSortMenu() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = searchParams.get("sort") ?? "newest";

  function pick(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value === "newest") params.delete("sort");
    else params.set("sort", value);
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <Select
      options={SORT_OPTIONS}
      value={current}
      onChange={pick}
      aria-label="Sort by"
      size="compact"
      className="col-span-2 min-w-0 sm:col-span-1 sm:w-[150px] sm:flex-shrink-0"
    />
  );
}
