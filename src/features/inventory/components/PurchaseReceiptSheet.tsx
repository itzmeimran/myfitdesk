"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { PaperclipIcon, UploadImageIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { attachPurchaseReceipt } from "../actions";
import { ID_CARD_ACCEPT, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";

export function PurchaseReceiptSheet({ purchaseId }: { purchaseId: string }) {
  const [open, setOpen] = useState(false);
  return <><Button icon={PaperclipIcon} type="button" variant="ink" size="sm" onClick={() => setOpen(true)}>Add bill</Button>
    <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Saved purchase" title="Attach a bill">
      <ReceiptForm purchaseId={purchaseId} onSuccess={() => setOpen(false)} />
    </Sheet></>;
}
function ReceiptForm({ purchaseId, onSuccess }: { purchaseId: string; onSuccess: () => void }) {
  const [state, action, pending] = useActionState(attachPurchaseReceipt, { error: null });
  const wasPending = useRef(false);
  const toast = useToast();
  useEffect(() => {
    if (wasPending.current && !pending && !state.error) { toast.success("Bill attached to the saved purchase."); onSuccess(); }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess, toast]);
  return <form action={action} className="flex flex-col gap-4"><input type="hidden" name="purchaseId" value={purchaseId} />
    <p className="text-[12px] text-mute">Stock and expenses are already recorded. This adds the attachment to that purchase.</p>
    <label className="flex flex-col gap-2 text-[12px] font-bold">Bill / receipt<input type="file" name="receipt" accept={ID_CARD_ACCEPT} required /><span className="font-normal text-mute">Image or PDF · up to {AVATAR_MAX_SIZE_LABEL}</span></label>
    {state.error ? <p role="alert" className="text-[12px] text-accent">{state.error}</p> : null}
    <Button icon={UploadImageIcon} type="submit" variant="primary" fullWidth pending={pending} pendingLabel="Attaching bill…">Attach bill</Button>
  </form>;
}
