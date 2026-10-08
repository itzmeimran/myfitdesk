"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { AdjustmentIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { Sheet } from "@/components/Sheet";
import { Select } from "@/components/Select";
import { Toggle } from "@/components/Toggle";
import { useToast } from "@/components/Toast";
import { recordReturn } from "../actions";
import { prepareInventorySubmission } from "../submission";
import { formatMinor } from "@/core/money/format";
import type { SaleRow } from "../queries";

type Props = { sale: SaleRow; returnedQuantity: number; returnedBase: number; returnedGst: number };
export function ReturnSaleSheet(props: Props) {
  const [open, setOpen] = useState(false);
  if (props.sale.quantity <= props.returnedQuantity) return <span className="text-[11px] text-mute">Fully returned</span>;
  return <><Button icon={AdjustmentIcon} type="button" variant="secondary" size="sm" onClick={() => setOpen(true)}>Return / correct sale</Button>
    <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Original sale" title="Return or refund">
      <ReturnForm {...props} onSuccess={() => setOpen(false)} />
    </Sheet></>;
}
function ReturnForm({ sale, returnedQuantity, returnedBase, returnedGst, onSuccess }: Props & { onSuccess: () => void }) {
  const [state, action, pending] = useActionState(recordReturn, { error: null });
  const [quantity, setQuantity] = useState("1");
  const [restock, setRestock] = useState(true);
  const toast = useToast();
  const wasPending = useRef(false);
  const remaining = sale.quantity - returnedQuantity;
  const qty = Number(quantity);
  const valid = Number.isInteger(qty) && qty > 0 && qty <= remaining;
  const refund = valid ? Math.round(sale.base_amount_minor * (returnedQuantity + qty) / sale.quantity) - returnedBase
    + Math.round(sale.gst_amount_minor * (returnedQuantity + qty) / sale.quantity) - returnedGst : 0;
  useEffect(() => {
    if (wasPending.current && !pending && !state.error) { toast.success("Return and refund recorded."); onSuccess(); }
    wasPending.current = pending;
  }, [pending, state.error, toast, onSuccess]);
  return <form action={action} onSubmit={(event) => prepareInventorySubmission(event.currentTarget)} className="flex flex-col gap-4">
    <input type="hidden" name="saleId" value={sale.id} /><input type="hidden" name="idempotencyKey" defaultValue="" />
    <p className="text-[12px] text-mute">Sale on {sale.sale_date} · {remaining} of {sale.quantity} units still returnable. Refunds are recorded today and preserve the original sale.</p>
    <label className="flex flex-col gap-1 text-[12px] font-bold">Quantity returned<input name="quantity" type="number" min="1" max={remaining} required value={quantity} onChange={(event) => setQuantity(event.target.value)} className="border-[1.5px] border-line px-3 py-2.5" /></label>
    <Button icon={AdjustmentIcon} type="button" variant="text" size="sm" onClick={() => setQuantity(String(remaining))}>Return all remaining units / reverse sale</Button>
    <Toggle name="restock" checked={restock} onChange={setRestock} label="Return the units to stock" />
    <p className="text-[11px] text-mute">Turn this off for damaged or unusable goods. Their original cost remains a loss. Expired batches returned to stock remain unavailable for sale.</p>
    <label className="flex flex-col gap-1 text-[12px] font-bold">Refund method<Select name="paymentMethod" defaultValue={sale.payment_method} aria-label="Refund method" options={[{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "bank_transfer", label: "Bank transfer" }, { value: "cheque", label: "Cheque" }]} /></label>
    <label className="flex flex-col gap-1 text-[12px] font-bold">Reason<textarea name="reason" required maxLength={500} rows={2} className="border-[1.5px] border-line px-3 py-2.5" placeholder="Customer return or sale entered incorrectly" /></label>
    <div className="border-[1.5px] border-line bg-sand/40 p-3 text-[13px] font-bold">Refund including GST: {formatMinor(refund, sale.currency)}</div>
    <p className="text-[11px] text-mute">Record this after arranging repayment to the customer. Saving the refund record does not transfer money.</p>
    {state.error ? <p role="alert" className="text-[12px] text-accent">{state.error}</p> : null}
    <Button icon={AdjustmentIcon} type="submit" variant="primary" fullWidth pending={pending} disabled={!valid} pendingLabel="Recording return…">Record return and refund</Button>
  </form>;
}
