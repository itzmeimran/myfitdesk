"use client";

import { useActionState, useEffect, useRef } from "react";
import { recordPayment, type RecordPaymentState } from "@/features/payments/actions";
import type { SubscriptionRow } from "@/features/subscriptions/queries";

const initialState: RecordPaymentState = { error: null };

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
}: {
  memberId: string;
  subscriptions: SubscriptionRow[];
}) {
  const [state, formAction, pending] = useActionState(recordPayment, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
    }
    wasPending.current = pending;
  }, [pending, state.error]);

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3 border-[1.5px] border-line p-4"
    >
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Record a payment
      </span>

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
          placeholder="Amount (₹)"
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
        className="bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Recording…" : "Record payment"}
      </button>
    </form>
  );
}
