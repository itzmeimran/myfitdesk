"use client";

import { useState } from "react";
import { Button } from "@/components/Button";
import { BackIcon, EditIcon, SubscriptionIcon } from "@/core/ui/icons";

/**
 * The "Change plan" section when an upcoming plan already exists.
 *
 * Renewal is already taken care of by that plan, so the plan catalogue (and its
 * Renew buttons) stays out of the way: one box says what is scheduled and what
 * picking a different plan would do, and the catalogue only opens if the owner
 * asks to pick a different plan.
 */
export function ChangeUpcomingPlan({
  message,
  children,
}: {
  message: string;
  /** The plan catalogue, rendered by the page. */
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 border-[1.5px] border-line bg-sand/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <SubscriptionIcon size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
          <p className="text-[12.5px] leading-relaxed text-ink">{message}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={open ? BackIcon : EditIcon}
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="shrink-0"
        >
          {open ? "Keep upcoming plan" : "Choose a different plan"}
        </Button>
      </div>
      {open ? children : null}
    </div>
  );
}
