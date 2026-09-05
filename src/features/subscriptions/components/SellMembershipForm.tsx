"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { sellMembership, type SellMembershipState } from "@/features/subscriptions/actions";
import type { PlanRow } from "@/features/subscriptions/queries";
import { todayIsoDate } from "@/core/dates/add-days";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RenewIcon } from "@/core/ui/icons";

const initialState: SellMembershipState = { error: null };

export function SellMembershipForm({
  memberId,
  plans,
  onSuccess,
}: {
  memberId: string;
  plans: PlanRow[];
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(sellMembership, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [selectedPlanId, setSelectedPlanId] = useState("");

  const selectedPlan = plans.find((p) => p.id === selectedPlanId) ?? null;

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      setSelectedPlanId("");
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="memberId" value={memberId} />

      <select
        name="planId"
        value={selectedPlanId}
        onChange={(e) => setSelectedPlanId(e.target.value)}
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      >
        <option value="">Custom membership</option>
        {plans.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} — {p.duration_days}d
          </option>
        ))}
      </select>

      {!selectedPlanId ? (
        <div className="grid grid-cols-2 gap-2.5">
          <input
            name="planName"
            placeholder="Membership name"
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
          <input
            name="durationDays"
            type="number"
            min="1"
            placeholder="Duration (days)"
            required
            className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="startDate"
          type="date"
          defaultValue={todayIsoDate()}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          key={selectedPlan?.id ?? "custom"}
          name="priceRupees"
          placeholder="Price paid (₹)"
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

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={RenewIcon} pending={pending}>
          {pending ? "Selling…" : "Sell membership"}
        </ButtonLabel>
      </button>
    </form>
  );
}
