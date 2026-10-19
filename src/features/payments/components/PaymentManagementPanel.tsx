"use client";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";


import { useActionState, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import {
  editRecordedPayment,
  getEditImpact,
  getVoidImpact,
  voidRecordedPayment,
  type EditImpact,
  type ManagePaymentState,
  type RefundMembershipDecision,
  type VoidImpact,
} from "@/features/payments/actions";
import { Toggle } from "@/components/Toggle";
import { formatMinor } from "@/core/money/format";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { RANGE } from "@/core/validation/limits";
import { checkPeriodDates, editEffectNotes, parseAmountMinor, periodBalance } from "@/features/payments/edit-impact-logic";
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

  /** `cancelPeriod` opens the void with "cancel this membership period too" already
   * chosen, for the shortcut in the Edit form. It only takes effect when the period
   * can actually be cancelled (the server decides that, not this flag). */
  function toggleVoid(cancelPeriod = false) {
    const opening = cancelPeriod || mode !== "void";
    const request = ++impactRequest.current;
    setMode(opening ? "void" : null);
    if (opening) {
      setVoidImpact(null);
      startImpactLoad(async () => {
        try {
          const impact = await getVoidImpact(paymentId);
          if (request !== impactRequest.current) return;
          setTermDecision(cancelPeriod && impact.term && !impact.cancelBlockedReason ? "revoke" : impact.defaultDecision);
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
            onClick={() => toggleVoid()}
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
          <EditPaymentForm
            key={editKey}
            active={mode === "edit"}
            paymentId={paymentId}
            amountMinor={amountMinor}
            method={method}
            paidAt={paidAt}
            timeZone={timeZone}
            reference={reference}
            note={note}
            editAction={editAction}
            editPending={editPending}
            editState={editState}
            canVoid={canVoid}
            onVoidAndCancel={() => toggleVoid(true)}
          />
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

/** The Edit form. Lives in its own component, keyed by the saved values, so a corrected
 * payment remounts it with what was saved and the reason box comes back empty. */
export function EditPaymentForm({
  initialImpact = null,
  active,
  paymentId,
  amountMinor,
  method,
  paidAt,
  timeZone,
  reference,
  note,
  editAction,
  editPending,
  editState,
  canVoid,
  onVoidAndCancel,
}: {
  /** The membership context when the caller already has it; the form then skips its own fetch. */
  initialImpact?: EditImpact | null;
  active: boolean;
  paymentId: string;
  amountMinor: number;
  method: string;
  paidAt: string;
  timeZone?: string | null;
  reference: string | null;
  note?: string | null;
  editAction: (formData: FormData) => void;
  editPending: boolean;
  editState: ManagePaymentState;
  canVoid: boolean;
  onVoidAndCancel: () => void;
}) {
  const originalDate = dateInputValue(paidAt, timeZone);
  const [amountText, setAmountText] = useState((amountMinor / 100).toFixed(2));
  const [paidDate, setPaidDate] = useState(originalDate);
  const [changePeriod, setChangePeriod] = useState(false);
  const [termStart, setTermStart] = useState(initialImpact?.term?.startDate ?? "");
  const [termEnd, setTermEnd] = useState(initialImpact?.term?.endDate ?? "");

  // The membership this payment paid for, loaded the first time the form is opened
  // (not on every receipt open). Null until then, and for a payment tied to no membership.
  const [impact, setImpact] = useState<EditImpact | null>(initialImpact);
  const requested = useRef(initialImpact !== null);
  useEffect(() => {
    if (!active || requested.current) return;
    requested.current = true;
    let cancelled = false;
    getEditImpact(paymentId)
      .then((result) => {
        if (cancelled) return;
        setImpact(result);
        if (result.term) {
          setTermStart(result.term.startDate);
          setTermEnd(result.term.endDate);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setImpact({ term: null, otherPaidMinor: 0, thisPaidMinor: amountMinor, canChangeDates: false, error: "Couldn't check the membership this payment paid for." });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, paymentId, amountMinor]);

  const term = impact?.term ?? null;
  const currency = term?.currency ?? "INR";
  const newAmountMinor = parseAmountMinor(amountText);
  const periodChanged = Boolean(term && changePeriod && (termStart !== term.startDate || termEnd !== term.endDate));
  const datesCheck = term && changePeriod ? checkPeriodDates(termStart, termEnd, RANGE.durationDays) : null;
  const notes = editEffectNotes({
    term,
    otherPaidMinor: impact?.otherPaidMinor ?? 0,
    currentAmountMinor: amountMinor,
    newAmountMinor,
    paidDateChanged: paidDate !== originalDate,
    formatMoney: (minor) => formatMinor(minor, currency),
    formatDate: formatIsoDateForDisplay,
  });
  const balanceNow = term
    ? periodBalance({ agreedPriceMinor: term.agreedPriceMinor, otherPaidMinor: impact?.otherPaidMinor ?? 0, amountMinor })
    : null;

  return (
    <form
      action={editAction}
      onSubmit={(event) => {
        if (datesCheck?.error) event.preventDefault();
      }}
      className="mt-2 flex flex-col gap-2.5 border-[1.5px] border-line p-3"
    >
      <input type="hidden" name="paymentId" value={paymentId} />

      {active && impact === null ? (
        <p className="text-[11.5px] text-mute">Checking the membership this payment paid for…</p>
      ) : null}
      {impact?.error ? <p className="text-[11.5px] font-medium text-accent">{impact.error}</p> : null}

      {term && balanceNow ? (
        <div className="flex flex-col gap-1.5 border-[1.5px] border-line bg-sand/40 px-3 py-2.5">
          <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Membership this payment paid for</span>
          <span className="text-[12px] font-medium text-ink">
            {term.planName} · {formatIsoDateForDisplay(term.startDate)} – {formatIsoDateForDisplay(term.endDate)}
            {term.upcoming ? " · starts later" : term.ended ? " · ended" : ""}
          </span>
          <span className="text-[11.5px] text-mute">
            Paid {formatMinor(balanceNow.paidMinor, currency)} of {formatMinor(term.agreedPriceMinor, currency)}
            {balanceNow.dueMinor > 0 ? ` · ${formatMinor(balanceNow.dueMinor, currency)} due` : " · paid in full"}
          </span>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <input
          name="amountRupees"
          value={amountText}
          onChange={(event) => setAmountText(event.target.value)}
          aria-label="Amount"
          inputMode="decimal"
          required
          className={FIELD}
        />
        <Select name="method"
defaultValue={String(method)}
aria-label="Payment method"
options={[({ value: String("cash"), label: "Cash" }), ({ value: String("upi"), label: "UPI" }), ({ value: String("card"), label: "Card" }), ({ value: String("bank_transfer"), label: "Bank transfer" }), ({ value: String("cheque"), label: "Cheque" }), ({ value: String("other"), label: "Other offline" })]} />
      </div>
      <DatePicker name="paidAtDate"
value={paidDate}
onChange={setPaidDate}
max={dateInputValue(new Date().toISOString(), timeZone)}
required
ariaLabel={"paidAtDate"}
size="field" />
      <input name="reference" defaultValue={reference ?? ""} placeholder="Reference (optional)" className={FIELD} />
      <input name="note" defaultValue={note ?? ""} placeholder="Note (optional)" className={FIELD} />

      {term && impact?.canChangeDates ? (
        <div className="flex flex-col gap-2.5 border-[1.5px] border-line p-2.5">
          <Toggle
            checked={changePeriod}
            onChange={setChangePeriod}
            label="Change membership period"
            hint="Move the first and last day. The price and what has been paid stay as they are."
          />
          {changePeriod ? (
            // Rendered, and sent, only while the owner has chosen to change the period.
            <>
              <input type="hidden" name="termId" value={term.id} />
              <input type="hidden" name="termStart" value={termStart} />
              <input type="hidden" name="termEnd" value={termEnd} />
              <div className="grid grid-cols-2 gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Starts</span>
                  <DatePicker value={termStart} onChange={setTermStart} ariaLabel="Membership starts" size="field" />
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Ends</span>
                  <DatePicker value={termEnd} onChange={setTermEnd} min={termStart || undefined} ariaLabel="Membership ends" size="field" />
                </div>
              </div>
              {datesCheck?.error ? (
                <p role="alert" className="text-[11.5px] font-medium text-accent">{datesCheck.error}</p>
              ) : periodChanged && datesCheck?.days ? (
                <p className="text-[11.5px] text-mute">
                  The period will run {formatIsoDateForDisplay(termStart)} – {formatIsoDateForDisplay(termEnd)} ({datesCheck.days} {datesCheck.days === 1 ? "day" : "days"}).
                </p>
              ) : (
                <p className="text-[11.5px] text-mute">Change a date above to move the period.</p>
              )}
            </>
          ) : null}
        </div>
      ) : null}

      {notes.map((item) => (
        <p key={item.text} className={`text-[11.5px] leading-relaxed ${item.tone === "warn" ? "font-medium text-accent" : "text-mute"}`}>
          {item.text}
        </p>
      ))}

      {term && canVoid && !term.ended ? (
        <button
          type="button"
          onClick={onVoidAndCancel}
          className="flex items-center gap-1.5 self-start text-[11.5px] font-bold text-accent underline underline-offset-2"
        >
          <RejectIcon size={13} aria-hidden />
          Void this payment and cancel the period instead…
        </button>
      ) : null}

      <textarea name="reason" required minLength={3} placeholder="Reason for correction *" className={`${FIELD} min-h-20 resize-y`} />
      {editState.error ? <p className="fade-in text-[11.5px] font-medium text-accent">{editState.error}</p> : null}
      {editState.ok ? <p className="fade-in text-[11.5px] font-medium text-positive">Payment corrected. The previous values remain in the audit trail.</p> : null}
      <Button type="submit" variant="primary" icon={SaveIcon} pending={editPending} pendingLabel="Saving…" disabled={Boolean(datesCheck?.error)}>
        {periodChanged ? "Save correction and period" : "Save correction"}
      </Button>
    </form>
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
