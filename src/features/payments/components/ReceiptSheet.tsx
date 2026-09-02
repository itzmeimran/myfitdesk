"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { formatMinor } from "@/core/money/format";

/** Wraps a transaction/payment row so tapping it opens a receipt sheet with
 * the real fields this app actually has — Branch and Collected by come from
 * payments.branch_id/recorded_by (real columns, just not previously joined
 * in); an invoice number and the payer's UPI VPA don't exist anywhere in
 * this schema, so they're still not fabricated here. */
export function ReceiptSheet({
  children,
  className,
  memberName,
  memberPhone,
  amountMinor,
  currency,
  method,
  status,
  reference,
  paidAt,
  covers,
  branchName,
  collectedByName,
}: {
  children: React.ReactNode;
  className?: string;
  memberName: string;
  memberPhone?: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  status: "pending_confirmation" | "succeeded" | "cancelled";
  reference: string | null;
  paidAt: string;
  covers?: string | null;
  branchName?: string | null;
  collectedByName?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [shareState, setShareState] = useState<"idle" | "copied">("idle");

  const dateLabel = new Date(paidAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const statusLabel =
    status === "succeeded" ? "Paid" : status === "pending_confirmation" ? "Pending confirmation" : "Cancelled";
  const amountLabel = formatMinor(amountMinor, currency);

  const rows: { k: string; v: string }[] = [
    { k: "Status", v: statusLabel },
    { k: "Member", v: memberName },
    { k: "Date", v: dateLabel },
    { k: "Mode", v: method.replace("_", " ") },
  ];
  if (reference) rows.push({ k: method === "upi" ? "UPI ref" : "Reference", v: reference });
  if (collectedByName) rows.push({ k: "Collected by", v: collectedByName });
  if (branchName) rows.push({ k: "Branch", v: branchName });

  async function handleShare() {
    const text = [
      `Payment received: ${amountLabel}`,
      `${memberName} · ${method.replace("_", " ")}${reference ? ` · ref ${reference}` : ""}`,
      dateLabel,
      covers ? `Covers ${covers}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "Payment receipt", text });
      } catch {
        // User dismissed the share sheet — nothing to do.
      }
      return;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      setShareState("copied");
      setTimeout(() => setShareState("idle"), 1500);
    }
  }

  const waHref = memberPhone
    ? `https://wa.me/${memberPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(
        `Hi ${memberName}, here's your receipt: ${amountLabel} received on ${dateLabel}${covers ? ` (covers ${covers})` : ""}.`,
      )}`
    : null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow={status === "succeeded" ? "Payment received" : status === "pending_confirmation" ? "Payment pending" : "Payment cancelled"}
        title={amountLabel}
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

        {covers ? (
          <div className="flex flex-col gap-1 border-[1.5px] border-line bg-sand/60 px-3.5 py-3">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">Covers</span>
            <span className="text-[13px] font-bold">{covers}</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={handleShare}
            className="border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink"
          >
            {shareState === "copied" ? "Copied to clipboard" : "Share receipt"}
          </button>
          {waHref ? (
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-center text-[11.5px] font-bold text-accent underline underline-offset-2"
            >
              Send receipt to member
            </a>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}
