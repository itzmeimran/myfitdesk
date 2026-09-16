"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { NextIcon, SpinnerIcon } from "@/core/ui/icons";

/**
 * The Branches screen's own "Switch to this branch" header control. A plain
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
      className="press-scale group flex flex-shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-[0.1em] text-paper/75 transition-colors hover:text-hi disabled:pointer-events-none disabled:opacity-60"
    >
      {isPending ? (
        <>
          <SpinnerIcon size={12} className="animate-spin" aria-hidden />
          Switching…
        </>
      ) : (
        <>
          Switch
          <NextIcon size={12} aria-hidden className="transition-transform group-hover:translate-x-0.5" />
        </>
      )}
    </button>
  );
}
