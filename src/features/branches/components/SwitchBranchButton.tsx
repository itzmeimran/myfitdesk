"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { BranchesIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

/**
 * The Branches screen's own "Switch to this branch" row action. A plain
 * `<Link href="...?branch=...">` here shows nothing while the new branch's
 * data loads — a searchParams-only navigation to the same route doesn't
 * trigger the segment's loading.tsx, the same reason BranchSwitchSheet
 * (the header switcher) drives its own pending state via useTransition
 * instead of relying on it.
 */
export function SwitchBranchButton({ href }: { href: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() => startTransition(() => router.push(href))}
      className="flex min-h-[40px] items-center justify-center gap-2 border-[1.5px] border-ink text-[11.5px] font-bold text-ink transition hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60"
    >
      {isPending ? (
        <>
          <SpinnerIcon size={ICON_SIZE.button} className="animate-spin" aria-hidden />
          Switching…
        </>
      ) : (
        <>
          <BranchesIcon size={ICON_SIZE.button} aria-hidden />
          Switch to this branch
        </>
      )}
    </button>
  );
}
