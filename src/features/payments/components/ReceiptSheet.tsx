"use client";

import { useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SubmitButton } from "@/components/SubmitButton";
import { formatMinor } from "@/core/money/format";
import { sendPaymentLink } from "@/features/payment-gateway/actions";
import { describeInstrument, extractVpa } from "@/features/payment-gateway/instrument";
import { buildReceiptMessage } from "@/features/payments/receipt-message";

/** Wraps a transaction/payment row so tapping it opens a receipt sheet with
 * the real fields this app actually has. Branch, Collected by, Instrument,
 * Paid from, and Invoice are all genuinely stored data — the first two on
 * every payment (branch_id/recorded_by), the last three only once a
 * connected payment gateway actually collected the money (payments.provider
 * /provider_metadata/invoice_number — see migration 0009); none of them
 * are ever shown for an offline cash/manually-confirmed-UPI payment, since
 * that data genuinely doesn't exist for those. Mode always shows the real
 * method (e.g. "UPI"), not a generic "Awaiting" — this app only ever puts
 * UPI payments into pending_confirmation, so the real method is more
 * informative than restating the Status row.
 *
 * canConfirm + confirmAction/rejectAction let an owner resolve a pending UPI
 * payment manually. gatewayConnected additionally offers a real "Send
 * payment link" action (src/features/payment-gateway/) that creates an
 * actual Razorpay Payment Link and only the gateway's own verified webhook
 * — never this button — ever marks the payment succeeded. */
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
  provider,
  providerMetadata,
  invoiceNumber,
  paymentLinkUrl,
  gatewayConnected,
  paymentId,
  canConfirm,
  confirmAction,
  rejectAction,
  canRefund,
  refundAction,
  gymName,
  gymContactPhone,
  gymContactEmail,
  planName,
  nextExpiryOn,
}: {
  children: React.ReactNode;
  className?: string;
  memberName: string;
  memberPhone?: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  status: "pending_confirmation" | "succeeded" | "cancelled" | "refunded";
  reference: string | null;
  paidAt: string;
  covers?: string | null;
  branchName?: string | null;
  collectedByName?: string | null;
  provider?: "razorpay" | "phonepe" | null;
  providerMetadata?: Record<string, unknown> | null;
  invoiceNumber?: string | null;
  paymentLinkUrl?: string | null;
  gatewayConnected?: boolean;
  paymentId?: string;
  canConfirm?: boolean;
  confirmAction?: (formData: FormData) => void | Promise<void>;
  rejectAction?: (formData: FormData) => void | Promise<void>;
  canRefund?: boolean;
  refundAction?: (formData: FormData) => void | Promise<void>;
  /** Gym profile fields for the customer-facing receipt text (name, contact
   * details) — see buildReceiptMessage. Falls back to "MyFitDesk" if the
   * caller doesn't have the org loaded (should always be provided in
   * practice; every real call site has ctx.organization on hand). */
  gymName?: string;
  gymContactPhone?: string | null;
  gymContactEmail?: string | null;
  planName?: string | null;
  nextExpiryOn?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [shareState, setShareState] = useState<"idle" | "copied">("idle");
  const [linkPending, setLinkPending] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkUrl, setLinkUrl] = useState<string | null>(paymentLinkUrl ?? null);

  const dateLabel = new Date(paidAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const statusLabel =
    status === "succeeded"
      ? "Paid"
      : status === "pending_confirmation"
        ? "Pending confirmation"
        : status === "refunded"
          ? "Refunded"
          : "Cancelled";
  const amountLabel = formatMinor(amountMinor, currency);
  const instrument = provider ? describeInstrument(providerMetadata ?? null) : null;
  const paidFrom = provider ? extractVpa(providerMetadata ?? null) : null;

  const rows: { k: string; v: string }[] = [
    { k: "Status", v: statusLabel },
    { k: "Member", v: memberName },
    { k: "Date", v: dateLabel },
    { k: "Mode", v: method.replace("_", " ") },
  ];
  if (instrument) rows.push({ k: "Instrument", v: instrument });
  if (paidFrom) rows.push({ k: "Paid from", v: paidFrom });
  if (reference) rows.push({ k: method === "upi" ? "UPI ref" : "Reference", v: reference });
  if (collectedByName) rows.push({ k: "Collected by", v: collectedByName });
  if (branchName) rows.push({ k: "Branch", v: branchName });
  if (invoiceNumber) rows.push({ k: "Invoice", v: invoiceNumber });

  const nextExpiryLabel = nextExpiryOn
    ? new Date(`${nextExpiryOn}T00:00:00.000Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;

  const receiptText = buildReceiptMessage({
    gymName: gymName ?? "MyFitDesk",
    gymContactPhone,
    gymContactEmail,
    receiptNumber: invoiceNumber,
    memberName,
    memberPhone,
    amountLabel,
    dateLabel,
    method: method.replace("_", " "),
    planName,
    statusLabel,
    nextExpiryLabel,
  });

  async function handleShare() {
    const text = receiptText;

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

  async function handleSendLink() {
    if (!paymentId) return;
    setLinkPending(true);
    setLinkError(null);
    const result = await sendPaymentLink(paymentId);
    setLinkPending(false);
    if (result.error || !result.url) {
      setLinkError(result.error ?? "Couldn't create a payment link.");
      return;
    }
    setLinkUrl(result.url);
    if (memberPhone) {
      const digits = memberPhone.replace(/[^0-9]/g, "");
      const text = `Hi ${memberName}, please pay ${amountLabel} using this link: ${result.url}`;
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(result.url);
    }
  }

  const waHref = memberPhone
    ? `https://wa.me/${memberPhone.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(receiptText)}`
    : null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow={
          status === "succeeded"
            ? "Payment received"
            : status === "pending_confirmation"
              ? "Payment pending"
              : status === "refunded"
                ? "Payment refunded"
                : "Payment cancelled"
        }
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

        {status === "pending_confirmation" && gatewayConnected && paymentId ? (
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              disabled={linkPending}
              onClick={handleSendLink}
              className="bg-hi py-3 text-[13px] font-bold text-ink transition hover:bg-ink hover:text-hi disabled:opacity-60"
            >
              {linkPending ? "Sending…" : linkUrl ? "Send payment link again" : "Send payment link"}
            </button>
            {linkError ? (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {linkError}
              </p>
            ) : null}
          </div>
        ) : null}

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

        {canRefund && status === "succeeded" && paymentId && refundAction ? (
          <form action={refundAction}>
            <input type="hidden" name="paymentId" value={paymentId} />
            <SubmitButton
              pendingLabel="Refunding…"
              className="w-full border-[1.5px] border-line py-3 text-[12.5px] font-bold text-mute transition hover:border-accent hover:text-accent"
            >
              Refund payment
            </SubmitButton>
          </form>
        ) : null}
      </Sheet>
    </>
  );
}
