"use client";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";


import { useActionState, useState, type ReactNode } from "react";
import {
  editRecordedPayment,
  voidRecordedPayment,
  type ManagePaymentState,
} from "@/features/payments/actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { EditIcon, RejectIcon } from "@/core/ui/icons";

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
            onClick={() => setMode(mode === "void" ? null : "void")}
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
            <button
              type="submit"
              disabled={editPending}
              className="press-scale flex items-center justify-center bg-ink py-2.5 text-[12px] font-bold text-paper transition-colors duration-150 hover:bg-ink/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={EditIcon} pending={editPending}>{editPending ? "Saving…" : "Save correction"}</ButtonLabel>
            </button>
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
            <p className="text-[11.5px] leading-relaxed text-mute">Voiding preserves this record and its audit history, but removes it from revenue and outstanding-balance calculations.</p>
            <textarea name="reason" required minLength={3} placeholder="Reason for voiding *" className={`${FIELD} min-h-20 resize-y`} />
            {voidState.error ? <p className="fade-in text-[11.5px] font-medium text-accent">{voidState.error}</p> : null}
            {voidState.ok ? <p className="fade-in text-[11.5px] font-medium text-positive">Payment voided.</p> : null}
            <button
              type="submit"
              disabled={voidPending}
              className="press-scale flex items-center justify-center bg-accent py-2.5 text-[12px] font-bold text-paper transition-colors duration-150 hover:bg-accent/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={RejectIcon} pending={voidPending}>{voidPending ? "Voiding…" : "Void payment"}</ButtonLabel>
            </button>
          </form>
        </Collapsible>
      ) : null}
    </div>
  );
}
