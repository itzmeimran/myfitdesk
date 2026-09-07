"use client";

import { useActionState, useEffect, useRef } from "react";
import { recordPayment, type RecordPaymentState } from "@/features/payments/actions";
import type { SubscriptionRow } from "@/features/subscriptions/queries";
import { ButtonLabel } from "@/components/ButtonLabel";
import { CardIcon } from "@/core/ui/icons";

const initialState: RecordPaymentState = { error: null };

/** Today's date, "YYYY-MM-DD", in the browser's own local timezone — the
 * person filling this form is presumably at (or near) the branch, so the
 * browser's own clock is the right default/max for the date picker. The
 * server re-validates against the member's actual branch timezone
 * (resolvePaidAtInstant), so this is only ever a UX convenience, never the
 * authoritative check. */
function todayForDateInput(): string {
  return new Date().toLocaleDateString("en-CA");
}

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
] as const;

export function RecordPaymentForm({
  memberId,
  subscriptions,
  onSuccess,
}: {
  memberId: string;
  subscriptions: SubscriptionRow[];
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(recordPayment, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const today = todayForDateInput();

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="memberId" value={memberId} />

      {subscriptions.length > 0 ? (
        <select
          name="subscriptionId"
          defaultValue=""
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        >
          <option value="">Not tied to a specific membership</option>
          {subscriptions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.plan_name_snapshot} ({s.start_date} → {s.end_date})
            </option>
          ))}
        </select>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="amountRupees"
          placeholder="Amount (₹) *"
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <select
          name="method"
          defaultValue="cash"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        >
          {METHODS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">
          Payment date — when was this actually received?
        </span>
        <input
          name="paidAtDate"
          type="date"
          defaultValue={today}
          max={today}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </label>

      <input
        name="reference"
        placeholder="Reference (UPI UTR, cheque no. — optional)"
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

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
        <ButtonLabel icon={CardIcon} pending={pending}>
          {pending ? "Recording…" : "Record payment"}
        </ButtonLabel>
      </button>
    </form>
  );
}
