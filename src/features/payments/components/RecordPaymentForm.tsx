"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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
  /** Set once the user has seen the "this looks like one you just took"
   * warning and chosen to record it anyway. The server re-checks and refuses
   * without the flag, so this is the prompt, not the gate. */
  const [confirmedDuplicate, setConfirmedDuplicate] = useState(false);

  useEffect(() => {
    // A duplicate warning is NOT a success — nothing was written, so the
    // sheet must stay open and the form must not reset.
    if (wasPending.current && !pending && !state.error && !state.duplicateSuspected) {
      formRef.current?.reset();
      setConfirmedDuplicate(false);
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, state.duplicateSuspected, onSuccess]);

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

      {state.duplicateSuspected ? (
        <div className="flex flex-col gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-accent">
            This may already have been recorded
          </span>
          <p className="text-[11.5px] leading-relaxed text-mute">
            A payment for the same member, amount and method was recorded in the last few minutes —
            possibly by someone else on the desk. Check the member&apos;s payment history before
            taking it again.
          </p>
          <label className="flex items-start gap-2 pt-0.5">
            <input
              type="checkbox"
              checked={confirmedDuplicate}
              onChange={(e) => setConfirmedDuplicate(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
            />
            <span className="text-[12px] font-medium text-ink">
              This is a separate payment — record it
            </span>
          </label>
        </div>
      ) : null}

      {/* Only rendered after the warning is accepted. The server refuses to
          write without it, so a replayed request can't skip the check. */}
      {confirmedDuplicate ? <input type="hidden" name="confirmDuplicate" value="1" /> : null}

      <button
        type="submit"
        disabled={pending || (!!state.duplicateSuspected && !confirmedDuplicate)}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={CardIcon} pending={pending}>
          {pending ? "Recording…" : state.duplicateSuspected ? "Record anyway" : "Record payment"}
        </ButtonLabel>
      </button>
    </form>
  );
}
