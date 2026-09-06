"use client";

import { useActionState, useEffect, useRef } from "react";
import { extendMembership, type ExtendMembershipState } from "@/features/subscriptions/actions";
import { addDaysToIsoDate, formatIsoDateForDisplay, todayIsoDate } from "@/core/dates/add-days";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RenewIcon } from "@/core/ui/icons";

const initialState: ExtendMembershipState = { error: null };

/** Client-side preview only — the server re-derives this authoritatively
 * from the actual row before writing anything (see extendMembership). */
function previewStartDate(currentEndDate: string): string {
  const today = todayIsoDate();
  const dayAfterEnd = addDaysToIsoDate(currentEndDate, 1);
  return dayAfterEnd > today ? dayAfterEnd : today;
}

export function ExtendMembershipForm({
  memberId,
  subscriptionId,
  planId,
  planName,
  currentEndDate,
  currentDurationDays,
  agreedPriceMinor,
  onSuccess,
}: {
  memberId: string;
  subscriptionId: string;
  /** null for a custom (no catalogue plan) membership — asks for a
   * duration instead of relying on a plan's own configured length. */
  planId: string | null;
  planName: string;
  currentEndDate: string;
  currentDurationDays: number;
  agreedPriceMinor: number;
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(extendMembership, initialState);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  const startDate = previewStartDate(currentEndDate);
  const previewEndDate = planId ? null : addDaysToIsoDate(startDate, currentDurationDays - 1);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="memberId" value={memberId} />
      <input type="hidden" name="subscriptionId" value={subscriptionId} />

      <div className="flex flex-col gap-1 border-[1.5px] border-line px-3 py-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-mute">Staying on</span>
        <span className="text-[13px] font-bold">{planName}</span>
        <span className="text-[11.5px] text-mute">
          New period starts {formatIsoDateForDisplay(startDate)}
          {previewEndDate ? ` – ${formatIsoDateForDisplay(previewEndDate)}` : ""}
        </span>
      </div>

      {!planId ? (
        <input
          name="durationDays"
          type="number"
          min="1"
          defaultValue={currentDurationDays}
          required
          placeholder="Extend by (days)"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      ) : null}

      <input
        name="priceRupees"
        placeholder="Price for this renewal (₹)"
        defaultValue={(agreedPriceMinor / 100).toFixed(2)}
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

      {planId ? (
        <input
          name="priceOverrideReason"
          placeholder="Reason for price change (only if different from plan price)"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      ) : null}

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={RenewIcon} pending={pending}>
          {pending ? "Extending…" : "Extend membership"}
        </ButtonLabel>
      </button>
    </form>
  );
}
