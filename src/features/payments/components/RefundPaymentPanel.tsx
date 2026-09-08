"use client";

import { useState, useTransition } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RestoreIcon, BackIcon } from "@/core/ui/icons";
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
      <button
        type="button"
        onClick={open}
        disabled={loading}
        className="flex w-full items-center justify-center border-[1.5px] border-line py-3 text-[12.5px] font-bold text-mute transition hover:border-accent hover:text-accent disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={RestoreIcon} pending={loading}>
          {loading ? "Checking…" : "Refund payment"}
        </ButtonLabel>
      </button>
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
        <button
          type="button"
          onClick={() => setImpact(null)}
          className="flex flex-1 items-center justify-center gap-2 border-[1.5px] border-ink py-2.5 text-[12px] font-bold text-ink"
        >
          <BackIcon size={14} aria-hidden />
          Cancel
        </button>
        <SubmitButton
          icon={RestoreIcon}
          pendingLabel="Refunding…"
          className="flex-[2] bg-ink py-2.5 text-[12.5px] font-bold text-hi transition hover:bg-accent"
        >
          {decision === "revoke" && term ? "Refund and cancel" : "Refund payment"}
        </SubmitButton>
      </div>
    </form>
  );
}
