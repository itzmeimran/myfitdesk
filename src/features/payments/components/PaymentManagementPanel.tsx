"use client";

import { useActionState, useState } from "react";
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

const FIELD = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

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

  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <div className="flex gap-2">
        {canEdit ? (
          <button type="button" onClick={() => setMode(mode === "edit" ? null : "edit")} className="flex-1 border-[1.5px] border-line py-2 text-[11.5px] font-bold text-ink">
            Edit payment
          </button>
        ) : null}
        {canVoid ? (
          <button type="button" onClick={() => setMode(mode === "void" ? null : "void")} className="flex-1 border-[1.5px] border-line py-2 text-[11.5px] font-bold text-accent">
            Void payment
          </button>
        ) : null}
      </div>

      {mode === "edit" ? (
        <form action={editAction} className="flex flex-col gap-2.5 border-[1.5px] border-line p-3">
          <input type="hidden" name="paymentId" value={paymentId} />
          <div className="grid grid-cols-2 gap-2">
            <input name="amountRupees" defaultValue={(amountMinor / 100).toFixed(2)} aria-label="Amount" required className={FIELD} />
            <select name="method" defaultValue={method} aria-label="Payment method" className={FIELD}>
              <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option><option value="other">Other offline</option>
            </select>
          </div>
          <input name="paidAtDate" type="date" defaultValue={dateInputValue(paidAt, timeZone)} max={dateInputValue(new Date().toISOString(), timeZone)} required className={FIELD} />
          <input name="reference" defaultValue={reference ?? ""} placeholder="Reference (optional)" className={FIELD} />
          <input name="note" defaultValue={note ?? ""} placeholder="Note (optional)" className={FIELD} />
          <textarea name="reason" required minLength={3} placeholder="Reason for correction *" className={`${FIELD} min-h-20 resize-y`} />
          {editState.error ? <p className="text-[11.5px] font-medium text-accent">{editState.error}</p> : null}
          {editState.ok ? <p className="text-[11.5px] font-medium text-positive">Payment corrected. The previous values remain in the audit trail.</p> : null}
          <button type="submit" disabled={editPending} className="flex items-center justify-center bg-ink py-2.5 text-[12px] font-bold text-paper disabled:opacity-60">
            <ButtonLabel icon={EditIcon} pending={editPending}>{editPending ? "Saving…" : "Save correction"}</ButtonLabel>
          </button>
        </form>
      ) : null}

      {mode === "void" ? (
        <form action={voidAction} className="flex flex-col gap-2.5 border-[1.5px] border-accent bg-accent/5 p-3">
          <input type="hidden" name="paymentId" value={paymentId} />
          <p className="text-[11.5px] leading-relaxed text-mute">Voiding preserves this record and its audit history, but removes it from revenue and outstanding-balance calculations.</p>
          <textarea name="reason" required minLength={3} placeholder="Reason for voiding *" className={`${FIELD} min-h-20 resize-y`} />
          {voidState.error ? <p className="text-[11.5px] font-medium text-accent">{voidState.error}</p> : null}
          {voidState.ok ? <p className="text-[11.5px] font-medium text-positive">Payment voided.</p> : null}
          <button type="submit" disabled={voidPending} className="flex items-center justify-center bg-accent py-2.5 text-[12px] font-bold text-paper disabled:opacity-60">
            <ButtonLabel icon={RejectIcon} pending={voidPending}>{voidPending ? "Voiding…" : "Void payment"}</ButtonLabel>
          </button>
        </form>
      ) : null}
    </div>
  );
}
