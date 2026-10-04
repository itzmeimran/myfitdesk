"use client";

import { Button } from "@/components/Button";
import { useState, useTransition } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { RestoreIcon, CancelIcon } from "@/core/ui/icons";
import { formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { getRefundImpact, type RefundImpact, type RefundMembershipDecision } from "@/features/payments/actions";

/**
 * Refunding, with the membership decision made in the open.
 *
 * A refund used to be one button that flipped the payment row and left the
 * term it paid for running — money and membership silently contradicting
 * each other. Pressing "Refund payment" now loads what that payment
 * actually bought and asks, showing the real days and money at stake
 * (nothing prorated or estimated — this schema has no proration concept).
 * A payment that bought no membership skips straight to the confirmation,
 * with nothing to decide.
 */
export function RefundPaymentPanel({
  paymentId,
  refundAction,
}: {
  paymentId: string;
  refundAction: (formData: FormData) => void | Promise<void>;
}) {
  const [impact, setImpact] = useState<RefundImpact | null>(null);
  const [decision, setDecision] = useState<RefundMembershipDecision>("keep");
  const [loading, startLoading] = useTransition();

  function open() {
    startLoading(async () => {
      const result = await getRefundImpact(paymentId);
      setDecision(result.defaultDecision);
      setImpact(result);
    });
  }

  if (!impact) {
    return (
      <Button variant="secondary" fullWidth icon={RestoreIcon} onClick={open} pending={loading} pendingLabel="Checking…">
        Refund payment
      </Button>
    );
  }

  if (impact.error) {
    return (
      <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
        {impact.error}
      </p>
    );
  }

  const term = impact.term;

  return (
    <form action={refundAction} className="flex flex-col gap-3 border-[1.5px] border-accent bg-accent/8 px-3 py-3">
      <input type="hidden" name="paymentId" value={paymentId} />
      <input type="hidden" name="membershipDecision" value={decision} />

      <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-accent">
        Refund this payment
      </span>

      {term ? (
        <>
          <div className="flex flex-col gap-0.5">
            <span className="text-[13px] font-bold text-ink">
              {term.planName}
              {term.frozen ? " (frozen)" : ""}
            </span>
            <span className="text-[11.5px] text-mute">
              {formatIsoDateForDisplay(term.startDate)} – {formatIsoDateForDisplay(term.endDate)} ·{" "}
              {formatMinor(term.agreedPriceMinor, term.currency)}
            </span>
            <span className="text-[11.5px] text-mute">
              {!term.stillRunning
                ? "This membership has already ended."
                : term.daysRemaining === 0
                  ? "Ends today."
                  : `${term.daysRemaining} ${term.daysRemaining === 1 ? "day" : "days"} still to run.`}
              {impact.fullyFunds
                ? " This payment covers the whole of it."
                : " This payment covers only part of it."}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {(
              [
                {
                  value: "revoke" as const,
                  title: "Cancel this membership too",
                  detail: term.stillRunning
                    ? `The member loses the remaining ${term.daysRemaining} ${term.daysRemaining === 1 ? "day" : "days"}. Any other membership they hold is untouched.`
                    : "It has already ended, so nothing changes for the member today.",
                },
                {
                  value: "keep" as const,
                  title: "Keep the membership running",
                  detail: "Refund the money only — a goodwill or partial refund.",
                },
              ] satisfies { value: RefundMembershipDecision; title: string; detail: string }[]
            ).map((option) => (
              <label key={option.value} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="membershipDecisionChoice"
                  checked={decision === option.value}
                  onChange={() => setDecision(option.value)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-[12px] font-medium text-ink">{option.title}</span>
                  <span className="text-[11px] leading-relaxed text-mute">{option.detail}</span>
                </span>
              </label>
            ))}
          </div>
        </>
      ) : (
        <p className="text-[11.5px] leading-relaxed text-mute">
          This payment isn&apos;t tied to a membership, so only the money is refunded. Nothing else
          changes.
        </p>
      )}

      <p className="text-[11px] leading-relaxed text-mute">
        Refunding is recorded here — the money itself has to be sent back the way it was taken.
      </p>

      <div className="flex gap-2">
        <Button variant="secondary" icon={CancelIcon} onClick={() => setImpact(null)} className="flex-1">
          Cancel
        </Button>
        <SubmitButton variant="primary" icon={RestoreIcon} pendingLabel="Refunding…" className="flex-[2]">
          {decision === "revoke" && term ? "Refund and cancel" : "Refund payment"}
        </SubmitButton>
      </div>
    </form>
  );
}
