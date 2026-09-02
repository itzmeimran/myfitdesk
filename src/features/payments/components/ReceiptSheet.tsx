"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SubmitButton } from "@/components/SubmitButton";
import { formatMinor } from "@/core/money/format";

/** Wraps a transaction/payment row so tapping it opens a receipt sheet with
 * the real fields this app actually has — Branch and Collected by come from
 * payments.branch_id/recorded_by (real columns, just not previously joined
 * in); an invoice number and the payer's UPI VPA don't exist anywhere in
 * this schema, so they're still not fabricated here. Mode always shows the
 * real method (e.g. "UPI"), not a generic "Awaiting" — this app only ever
 * puts UPI payments into pending_confirmation, so the real method is more
 * informative than restating the Status row.
 *
 * canConfirm + confirmAction/rejectAction let an owner resolve a pending UPI
 * payment right from the sheet — this app has no payment gateway (offline
 * recording + manual confirmation only, see CLAUDE.md), so this replaces the
 * mockup's "send payment link" concept with the real equivalent action. */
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
  paymentId,
  canConfirm,
  confirmAction,
  rejectAction,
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
  paymentId?: string;
  canConfirm?: boolean;
  confirmAction?: (formData: FormData) => void | Promise<void>;
  rejectAction?: (formData: FormData) => void | Promise<void>;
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

        {canConfirm && paymentId && confirmAction && rejectAction ? (
          <div className="flex gap-2">
            <form action={rejectAction} className="flex-1">
              <input type="hidden" name="paymentId" value={paymentId} />
              <SubmitButton
                pendingLabel="Rejecting…"
                className="w-full border-[1.5px] border-line py-3 text-[12.5px] font-bold text-mute transition hover:border-accent hover:text-accent"
              >
                Reject
              </SubmitButton>
            </form>
            <form action={confirmAction} className="flex-[2]">
              <input type="hidden" name="paymentId" value={paymentId} />
              <SubmitButton
                pendingLabel="Confirming…"
                className="w-full bg-hi py-3 text-[13px] font-bold text-ink transition hover:bg-ink hover:text-hi"
              >
                Confirm payment
              </SubmitButton>
            </form>
          </div>
        ) : null}
      </Sheet>
    </>
  );
}
