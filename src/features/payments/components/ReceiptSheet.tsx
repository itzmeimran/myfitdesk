"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { formatMinor } from "@/core/money/format";

/** Wraps a transaction/payment row so tapping it opens a receipt sheet with
 * the real fields this app actually has — no fabricated invoice numbers or
 * "collected by" names the schema doesn't track. */
export function ReceiptSheet({
  children,
  className,
  memberName,
  amountMinor,
  currency,
  method,
  status,
  reference,
  paidAt,
  covers,
}: {
  children: React.ReactNode;
  className?: string;
  memberName: string;
  amountMinor: number;
  currency: string;
  method: string;
  status: "pending_confirmation" | "succeeded" | "cancelled";
  reference: string | null;
  paidAt: string;
  covers?: string | null;
}) {
  const [open, setOpen] = useState(false);

  const rows: { k: string; v: string }[] = [
    {
      k: "Status",
      v: status === "succeeded" ? "Paid" : status === "pending_confirmation" ? "Pending confirmation" : "Cancelled",
    },
    { k: "Member", v: memberName },
    {
      k: "Date",
      v: new Date(paidAt).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    },
    { k: "Mode", v: method.replace("_", " ") },
  ];
  if (reference) rows.push({ k: "Reference", v: reference });
  if (covers) rows.push({ k: "Covers", v: covers });

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow={status === "succeeded" ? "Payment received" : status === "pending_confirmation" ? "Payment pending" : "Payment cancelled"}
        title={formatMinor(amountMinor, currency)}
      >
        <div className="flex flex-col">
          {rows.map((r) => (
            <div key={r.k} className="flex items-baseline justify-between gap-3.5 border-b border-line py-2.5">
              <span className="flex-shrink-0 text-[10px] font-bold uppercase tracking-[0.11em] text-mute">
                {r.k}
              </span>
              <span className="text-right text-[12px] font-bold capitalize">{r.v}</span>
            </div>
          ))}
        </div>
      </Sheet>
    </>
  );
}
