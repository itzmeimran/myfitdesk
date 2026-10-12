"use client";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";


import { useActionState, useRef, useState, useTransition, type ReactNode } from "react";
import {
  editRecordedPayment,
  getVoidImpact,
  voidRecordedPayment,
  type ManagePaymentState,
  type RefundMembershipDecision,
  type VoidImpact,
} from "@/features/payments/actions";
import { formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { EditIcon, RejectIcon, SaveIcon } from "@/core/ui/icons";

const initialState: ManagePaymentState = { error: null };

function dateInputValue(instant: string, timeZone?: string | null): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: timeZone || "Asia/Kolkata",
  }).format(new Date(instant));
}

const FIELD =
  "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none transition-colors hover:border-mute focus:border-ink";

/**
 * Animates its children open and closed. The panel is height-transitioned
 * through a CSS grid row (0fr <-> 1fr), which is the way to animate to an
 * intrinsic height without measuring it in JS, and it stays mounted while
 * closed so the collapse animates too — unmounting on close is what made the
 * old version snap shut. `inert` keeps a collapsed form out of the tab order
 * and away from screen readers. The app's global reduced-motion rule
 * collapses the transition duration for people who ask for that.
 */
function Collapsible({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
      }`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

export function PaymentManagementPanel({
  paymentId,
  amountMinor,
  method,
  paidAt,
  timeZone,
  reference,
  note,
  canEdit,
  canVoid,
}: {
  paymentId: string;
  amountMinor: number;
  method: string;
  paidAt: string;
  timeZone?: string | null;
  reference: string | null;
  note?: string | null;
  canEdit: boolean;
  canVoid: boolean;
}) {
  const [mode, setMode] = useState<"edit" | "void" | null>(null);
  const [editState, editAction, editPending] = useActionState(editRecordedPayment, initialState);
  const [voidState, voidAction, voidPending] = useActionState(voidRecordedPayment, initialState);
  // What the void would do to the membership period this payment bought,
  // loaded when the void form opens so the choice is made with real dates.
  const [voidImpact, setVoidImpact] = useState<VoidImpact | null>(null);
  const [termDecision, setTermDecision] = useState<RefundMembershipDecision>("keep");
  const [, startImpactLoad] = useTransition();
  const impactRequest = useRef(0);

  function toggleVoid() {
    const opening = mode !== "void";
    const request = ++impactRequest.current;
    setMode(opening ? "void" : null);
    if (opening) {
      setVoidImpact(null);
      startImpactLoad(async () => {
        try {
          const impact = await getVoidImpact(paymentId);
          if (request !== impactRequest.current) return;
          setTermDecision(impact.defaultDecision);
          setVoidImpact(impact);
        } catch {
          if (request !== impactRequest.current) return;
          setVoidImpact({ term: null, cancelBlockedReason: null, defaultDecision: "keep",
            error: "Couldn't check this membership. Close and reopen Void payment to try again." });
        }
      });
    }
  }

  if (!canEdit && !canVoid) return null;

  // Remounts the form when the saved values change, so a corrected payment
  // shows what was saved and the reason box comes back empty.
  const editKey = `${amountMinor}|${method}|${paidAt}|${reference ?? ""}|${note ?? ""}`;

  return (
    <div className="flex flex-col border-t border-line pt-3">
      <div className="flex gap-2">
        {canEdit ? (
          <button
            type="button"
            aria-expanded={mode === "edit"}
            onClick={() => setMode(mode === "edit" ? null : "edit")}
            className={`press-scale flex flex-1 items-center justify-center gap-1.5 border-[1.5px] py-2 text-[11.5px] font-bold text-ink transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
              mode === "edit" ? "border-ink bg-sand" : "border-line hover:border-ink hover:bg-sand"
            }`}
          >
            <EditIcon size={13} aria-hidden />
            Edit payment
          </button>
        ) : null}
        {canVoid ? (
          <button
            type="button"
            aria-expanded={mode === "void"}
            onClick={toggleVoid}
            className={`press-scale flex flex-1 items-center justify-center gap-1.5 border-[1.5px] py-2 text-[11.5px] font-bold text-accent transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              mode === "void"
                ? "border-accent bg-accent/10"
                : "border-line hover:border-accent hover:bg-accent/8"
            }`}
          >
            <RejectIcon size={13} aria-hidden />
            Void payment
          </button>
        ) : null}
      </div>

      {canEdit ? (
        <Collapsible open={mode === "edit"}>
          <form
            key={editKey}
            action={editAction}
            className="mt-2 flex flex-col gap-2.5 border-[1.5px] border-line p-3"
          >
            <input type="hidden" name="paymentId" value={paymentId} />
            <div className="grid grid-cols-2 gap-2">
              <input name="amountRupees" defaultValue={(amountMinor / 100).toFixed(2)} aria-label="Amount" required className={FIELD} />
              <Select name="method"
defaultValue={String(method)}
aria-label="Payment method"
options={[({ value: String("cash"), label: "Cash" }), ({ value: String("upi"), label: "UPI" }), ({ value: String("card"), label: "Card" }), ({ value: String("bank_transfer"), label: "Bank transfer" }), ({ value: String("cheque"), label: "Cheque" }), ({ value: String("other"), label: "Other offline" })]} />
            </div>
            <DatePicker name="paidAtDate"
defaultValue={dateInputValue(paidAt, timeZone)}
max={dateInputValue(new Date().toISOString(), timeZone)}
required
ariaLabel={"paidAtDate"}
size="field" />
            <input name="reference" defaultValue={reference ?? ""} placeholder="Reference (optional)" className={FIELD} />
            <input name="note" defaultValue={note ?? ""} placeholder="Note (optional)" className={FIELD} />
            <textarea name="reason" required minLength={3} placeholder="Reason for correction *" className={`${FIELD} min-h-20 resize-y`} />
            {editState.error ? <p className="fade-in text-[11.5px] font-medium text-accent">{editState.error}</p> : null}
            {editState.ok ? <p className="fade-in text-[11.5px] font-medium text-positive">Payment corrected. The previous values remain in the audit trail.</p> : null}
            <Button type="submit" variant="primary" icon={SaveIcon} pending={editPending} pendingLabel="Saving…">
              Save correction
            </Button>
          </form>
        </Collapsible>
      ) : null}

      {canVoid ? (
        <Collapsible open={mode === "void"}>
          <form
            action={voidAction}
            className="mt-2 flex flex-col gap-2.5 border-[1.5px] border-accent bg-accent/5 p-3"
          >
            <input type="hidden" name="paymentId" value={paymentId} />
            <p className="text-[11.5px] leading-relaxed text-mute">Voiding preserves this record and its history, but stops counting it as money received. If you keep its membership period, the unpaid balance will show as due.</p>
            <VoidTermChoice impact={voidImpact} decision={termDecision} onChange={setTermDecision} />
            <textarea name="reason" required minLength={3} placeholder="Reason for voiding *" className={`${FIELD} min-h-20 resize-y`} />
            {voidState.error ? <p className="fade-in text-[11.5px] font-medium text-accent">{voidState.error}</p> : null}
            {voidState.ok ? <p className="fade-in text-[11.5px] font-medium text-positive">Payment voided.</p> : null}
            <Button type="submit" variant="danger" icon={RejectIcon} pending={voidPending} disabled={!voidImpact || !!voidImpact.error} pendingLabel="Voiding…">
              {voidImpact?.term && termDecision === "revoke" ? "Void and cancel period" : "Void payment"}
            </Button>
          </form>
        </Collapsible>
      ) : null}
    </div>
  );
}

/**
 * The membership half of a void. Shown only when the payment bought a period
 * that is still running or booked. When the period also has other money on it
 * the choice is not offered at all — those payments must be dealt with first.
 */
function VoidTermChoice({
  impact,
  decision,
  onChange,
}: {
  impact: VoidImpact | null;
  decision: RefundMembershipDecision;
  onChange: (decision: RefundMembershipDecision) => void;
}) {
  if (!impact) return <p className="text-[11.5px] text-mute">Checking the membership this payment paid for…</p>;
  if (impact.error) return <p className="text-[11.5px] font-medium text-accent">{impact.error}</p>;
  const term = impact.term;
  if (!term) return null;

  const period = `${term.planName} · ${formatIsoDateForDisplay(term.startDate)} – ${formatIsoDateForDisplay(term.endDate)} · ${formatMinor(term.agreedPriceMinor, term.currency)}`;

  if (impact.cancelBlockedReason) {
    return (
      <div className="flex flex-col gap-0.5 border-[1.5px] border-line bg-paper px-3 py-2">
        <span className="text-[12px] font-medium text-ink">{period}</span>
        <span className="text-[11px] leading-relaxed text-mute">
          This membership period stays in place. {impact.cancelBlockedReason}
        </span>
      </div>
    );
  }

  const options: { value: RefundMembershipDecision; title: string; detail: string }[] = [
    {
      value: "revoke",
      title: "Cancel this membership period too",
      detail: term.upcoming
        ? "Use this when the payment was a mistake, such as an accidental renewal. Nothing will be due for it afterwards."
        : "The member loses this period from today. Any other period they hold is untouched.",
    },
    {
      value: "keep",
      title: "Keep the membership period",
      detail: "The period stays, and its full price shows as due until it is paid.",
    },
  ];

  return (
    <div className="flex flex-col gap-2 border-[1.5px] border-line bg-paper px-3 py-2.5">
      <input type="hidden" name="membershipDecision" value={decision} />
      <span className="text-[12px] font-medium text-ink">{period}</span>
      {options.map((option) => (
        <label key={option.value} className="flex items-start gap-2">
          <input
            type="radio"
            name="membershipDecisionChoice"
            checked={decision === option.value}
            onChange={() => onChange(option.value)}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-[12px] font-medium text-ink">{option.title}</span>
            <span className="text-[11px] leading-relaxed text-mute">{option.detail}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
