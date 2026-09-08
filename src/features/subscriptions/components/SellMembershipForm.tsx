"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { sellMembership, type SellMembershipState } from "@/features/subscriptions/actions";
import type { PlanRow } from "@/features/subscriptions/queries";
import { todayIsoDate, formatIsoDateForDisplay } from "@/core/dates/add-days";
import { formatMinor } from "@/core/money/format";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { RenewIcon } from "@/core/ui/icons";

const initialState: SellMembershipState = { error: null };

export function SellMembershipForm({
  memberId,
  plans,
  onSuccess,
  currentPlanId = null,
  currentPlanName = null,
  currentPlanDetail = null,
  defaultStartDate = null,
  chainedFromEndDate = null,
  submitLabel = "Sell membership",
  pendingLabel = "Selling…",
}: {
  memberId: string;
  plans: PlanRow[];
  onSuccess?: () => void;
  /** When set, this is a "change plan" rather than a first-time sale — the
   * member's current plan is excluded from the picker below (re-selecting
   * it isn't a plan change, it's a renewal — that's what "Extend" is for)
   * and shown for reference so the owner can see what they're moving off. */
  currentPlanId?: string | null;
  currentPlanName?: string | null;
  /** Price/period line shown next to currentPlanName, e.g. "₹2,800 · 12 Mar 2026 – 11 Mar 2027". */
  currentPlanDetail?: string | null;
  /** Where the new term should begin, resolved server-side. For a member
   * holding a live term this is the day AFTER it ends — defaulting to
   * *today* (what this form used to do) put every sale on top of the live
   * term, so the only way through was to cancel it and destroy whatever
   * paid days were left. Still editable; it is a default, not a lock. */
  defaultStartDate?: string | null;
  /** The end date `defaultStartDate` was chained onto, when it was. Shown so
   * the reason for the date is visible rather than mysterious. */
  chainedFromEndDate?: string | null;
  submitLabel?: string;
  pendingLabel?: string;
}) {
  const [state, formAction, pending] = useActionState(sellMembership, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  /** Flipped on when the user accepts the "this cancels their current
   * membership" warning. It renders a hidden input the server requires
   * before it will supersede anything — the check is server-side, so this is
   * the prompt, not the gate. */
  const [confirmed, setConfirmed] = useState(false);

  const selectablePlans = currentPlanId ? plans.filter((p) => p.id !== currentPlanId) : plans;
  const selectedPlan = selectablePlans.find((p) => p.id === selectedPlanId) ?? null;
  const toCancel = state.needsConfirmation ?? [];

  useEffect(() => {
    // A `needsConfirmation` response is NOT a success — nothing was written,
    // so the sheet must stay open and the form must not reset.
    if (wasPending.current && !pending && !state.error && !state.needsConfirmation) {
      formRef.current?.reset();
      setSelectedPlanId("");
      setConfirmed(false);
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, state.needsConfirmation, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="memberId" value={memberId} />

      {currentPlanName ? (
        <div className="flex flex-col gap-1 border-[1.5px] border-line px-3 py-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-mute">Currently on</span>
          <span className="text-[13px] font-bold">{currentPlanName}</span>
          {currentPlanDetail ? <span className="text-[11.5px] text-mute">{currentPlanDetail}</span> : null}
          <span className="text-[11.5px] text-mute">Pick the plan to switch this member to below.</span>
        </div>
      ) : null}

      <select
        name="planId"
        value={selectedPlanId}
        onChange={(e) => setSelectedPlanId(e.target.value)}
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      >
        <option value="">Custom membership</option>
        {selectablePlans.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} — {p.duration_days}d
          </option>
        ))}
      </select>

      {!selectedPlanId ? (
        <div className="grid grid-cols-2 gap-2.5">
          <input
            name="planName"
            placeholder="Membership name *"
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
          <input
            name="durationDays"
            type="number"
            min="1"
            placeholder="Duration (days) *"
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">
            Start date
            <RequiredMark />
          </span>
          <input
            name="startDate"
            type="date"
            defaultValue={defaultStartDate ?? todayIsoDate()}
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
          {chainedFromEndDate ? (
            <span className="text-[10.5px] leading-relaxed text-mute">
              Follows on from {formatIsoDateForDisplay(chainedFromEndDate)}, so no paid days are lost.
            </span>
          ) : null}
        </label>
        <input
          key={selectedPlan?.id ?? "custom"}
          name="priceRupees"
          placeholder="Price paid (₹) *"
          defaultValue={
            selectedPlan ? (selectedPlan.list_price_minor / 100).toFixed(2) : undefined
          }
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </div>

      {selectedPlan ? (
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

      {toCancel.length > 0 ? (
        <div className="flex flex-col gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-accent">
            {toCancel.length === 1 ? "This cancels their current membership" : "This cancels 2 memberships"}
          </span>
          {toCancel.map((t) => (
            <div key={t.id} className="flex flex-col gap-0.5">
              <span className="text-[13px] font-bold text-ink">
                {t.planName}
                {t.frozen ? " (frozen)" : ""}
              </span>
              <span className="text-[11.5px] text-mute">
                {formatIsoDateForDisplay(t.startDate)} – {formatIsoDateForDisplay(t.endDate)} ·{" "}
                {formatMinor(t.amountPaidMinor, t.currency)} paid
              </span>
              <span className="text-[11.5px] font-medium text-accent">
                {t.daysRemaining === 0
                  ? "Ends today"
                  : `${t.daysRemaining} ${t.daysRemaining === 1 ? "day" : "days"} still unused`}
              </span>
            </div>
          ))}
          <p className="text-[11.5px] leading-relaxed text-mute">
            Cancelling is not reversible and nothing is refunded automatically. To keep the current
            membership and add this one after it, set the start date to the day after it ends.
          </p>
          <label className="flex items-start gap-2 pt-0.5">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            />
            <span className="text-[12px] font-medium text-ink">
              Cancel {toCancel.length === 1 ? "it" : "them"} and sell this membership
            </span>
          </label>
        </div>
      ) : null}

      {/* Only present once the warning above has been accepted. The server
          re-checks for overlapping terms and refuses without this, so a
          replayed request can't skip the confirmation. */}
      {confirmed ? <input type="hidden" name="confirmSupersede" value="1" /> : null}

      <button
        type="submit"
        disabled={pending || (toCancel.length > 0 && !confirmed)}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={RenewIcon} pending={pending}>
          {pending ? pendingLabel : toCancel.length > 0 ? "Confirm and sell" : submitLabel}
        </ButtonLabel>
      </button>
    </form>
  );
}
