"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { SectionHeading } from "@/components/SectionHeading";
import { CancelIcon } from "@/core/ui/icons";
import { formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { cancelMembershipTerm } from "@/features/subscriptions/actions";

export type MembershipPeriod = {
  id: string;
  planName: string;
  startDate: string;
  endDate: string;
  status: string;
  agreedPriceMinor: number;
  currency: string;
  paidMinor: number | null;
  outstandingMinor: number | null;
};

/**
 * Every membership period the member holds now or has booked ahead, in date
 * order, with what has been paid on each. This is where a second period added
 * by a renewal becomes visible — the header card only ever shows the current
 * one — and where an owner can cancel a period nothing has paid for.
 */
export function MembershipPeriodsSection({
  periods,
  todayIso,
  canCancel,
}: {
  periods: MembershipPeriod[];
  todayIso: string;
  canCancel: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<MembershipPeriod | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (periods.length === 0) return null;

  function confirmCancel() {
    if (!confirming) return;
    const target = confirming;
    startTransition(async () => {
      try {
        const result = await cancelMembershipTerm(target.id);
        if (result.error) {
          setError(result.error);
          return;
        }
        setError(null);
        setConfirming(null);
        router.refresh();
      } catch {
        setError("Couldn't cancel this period. Check your connection and try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-2.5">
      <SectionHeading label="Membership periods" />
      <div className="flex flex-col gap-2">
        {periods.map((period) => {
          const upcoming = period.startDate > todayIso;
          const tag = period.status === "frozen" ? "Frozen" : upcoming ? "Upcoming" : "Current";
          const unpaid = period.paidMinor === 0;
          return (
            <div key={period.id} className="flex flex-col gap-2 border-[1.5px] border-line p-3.5">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">{tag}</span>
                  <span className="truncate text-[13.5px] font-bold">{period.planName}</span>
                  <span className="text-[11.5px] text-mute">
                    {formatIsoDateForDisplay(period.startDate)} – {formatIsoDateForDisplay(period.endDate)}
                  </span>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-0.5 text-right">
                  <span className="text-[12.5px] font-bold text-ink">
                    {formatMinor(period.agreedPriceMinor, period.currency)}
                  </span>
                  {period.outstandingMinor === null ? null : period.outstandingMinor > 0 ? (
                    <span className="bg-hi px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-ink">
                      {formatMinor(period.outstandingMinor, period.currency)} due
                    </span>
                  ) : (
                    <span className="text-[10.5px] font-medium text-positive">Paid</span>
                  )}
                </div>
              </div>
              {canCancel && unpaid ? (
                <Button
                  variant="text"
                  size="sm"
                  icon={CancelIcon}
                  onClick={() => {
                    setError(null);
                    setConfirming(period);
                  }}
                  className="self-start"
                >
                  Cancel this period
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>

      <ConfirmSheet
        open={confirming !== null}
        onClose={() => {
          if (!pending) setConfirming(null);
        }}
        eyebrow="Membership"
        title="Cancel this period?"
        confirmLabel="Cancel period"
        pendingLabel="Cancelling…"
        cancelLabel="Keep it"
        icon={CancelIcon}
        pending={pending}
        onConfirm={confirmCancel}
      >
        {confirming ? (
          <div className="flex flex-col gap-2">
            <p>
              {confirming.planName}, {formatIsoDateForDisplay(confirming.startDate)} –{" "}
              {formatIsoDateForDisplay(confirming.endDate)}, will be cancelled. Nothing has been paid for it,
              so no money changes. Its {formatMinor(confirming.agreedPriceMinor, confirming.currency)} will no
              longer show as due.
            </p>
            {confirming.startDate <= todayIso ? (
              <p className="font-medium text-accent">
                This period is running now, so the member loses it from today.
              </p>
            ) : null}
            {error ? <p className="font-medium text-accent">{error}</p> : null}
          </div>
        ) : null}
      </ConfirmSheet>
    </div>
  );
}
