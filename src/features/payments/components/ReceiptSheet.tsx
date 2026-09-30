"use client";

import { useEffect, useMemo, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { SubmitButton } from "@/components/SubmitButton";
import { ButtonLabel } from "@/components/ButtonLabel";
import {
  ShareIcon,
  SendIcon,
  PaymentLinkIcon,
  RejectIcon,
  ConfirmIcon,
  ExportIcon,
} from "@/core/ui/icons";
import { useToast } from "@/components/Toast";
import { sendPaymentLink } from "@/features/payment-gateway/actions";
import { getAutoReceiptStatus } from "@/features/payments/actions";
import { RazorpayCheckoutButton } from "@/features/payment-gateway/components/RazorpayCheckoutButton";
import { buildReceiptData, type ReceiptData } from "@/features/payments/receipt-data";
import { buildReceiptMessage } from "@/features/payments/receipt-message";
import { renderReceiptPng } from "@/features/payments/receipt-image";
import { ReceiptPreview } from "@/features/payments/components/ReceiptPreview";
import { RefundPaymentPanel } from "@/features/payments/components/RefundPaymentPanel";
import { PaymentManagementPanel } from "@/features/payments/components/PaymentManagementPanel";

/** Triggers a browser download of a generated file — the universal
 * fallback whenever the Web Share API isn't available or doesn't support
 * files (most desktop browsers). No library needed: an off-DOM anchor with
 * a blob: URL, clicked programmatically, is the standard technique. */
function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** True only when this browser can actually hand the given file to its
 * native share sheet — checked explicitly rather than inferred from a
 * try/catch, since some browsers implement `share()` for text/links only
 * and throw a plain TypeError (not a cancellation) for files. */
function canShareFile(file: File): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  );
}

function isUserCancelled(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

/** What the gym is told about an automatic WhatsApp receipt. "pending" is the
 * no-row-yet case: the send is scheduled with `after()`, so the row can
 * genuinely not exist for a moment after the payment lands. */
const AUTO_RECEIPT_LABEL: Record<string, string> = {
  pending: "Sending automatically on WhatsApp…",
  queued: "Queued to send on WhatsApp",
  processing: "Sending on WhatsApp…",
  sent: "Sent on WhatsApp",
  delivered: "Delivered on WhatsApp",
  read: "Read on WhatsApp",
  failed: "Automatic WhatsApp receipt failed",
  skipped: "Automatic WhatsApp receipt skipped",
};

/** Wraps a transaction/payment row so tapping it opens a receipt sheet with
 * the real fields this app actually has. Branch, Collected by, Instrument,
 * Paid from, and Invoice are all genuinely stored data — the first two on
 * every payment (branch_id/recorded_by), the last three only once a
 * connected payment gateway actually collected the money (payments.provider
 * /provider_metadata/invoice_number — see migration 0009); none of them
 * are ever shown for an offline manually recorded payment, since
 * that data genuinely doesn't exist for those. Mode always shows the real
 * method (e.g. "UPI"), not a generic "Awaiting" — this app only ever puts
 * gateway or legacy rows can be pending while manual UPI is immediately
 * recorded as succeeded, just like cash and card.
 *
 * ReceiptPreview renders the whole receipt document (the design imported
 * from the Claude Design project "Payment receipt redesign"), so this sheet
 * no longer repeats those same fields as a separate label/value list
 * underneath it — it contributes only the actions below. "Share via WhatsApp"/
 * "WhatsApp Member" generate a real branded receipt image client-side
 * (receipt-image.ts, plain Canvas 2D — no new dependency, no server round
 * trip) instead of a plain-text-only message.
 *
 * "Share via WhatsApp" prefers the Web Share API when this browser can actually
 * hand it a file — letting the visitor pick WhatsApp (or anything else)
 * from their own OS share sheet — falling back to downloading the PNG
 * otherwise. "WhatsApp Member" also uses native file sharing when available,
 * restoring the receipt PNG attachment. Browsers cannot both attach a local
 * file and preselect a WhatsApp contact, so its desktop fallback downloads
 * the PNG and opens the registered member's `wa.me/<digits>` chat with clear
 * instructions to attach that downloaded image.
 *
 * canConfirm + confirmAction/rejectAction let an owner resolve a legacy or
 * gateway pending payment. gatewayConnected additionally offers a real "Send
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
  note,
  paidAt,
  createdAt,
  timeZone,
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
  canEdit,
  canVoid,
  editedAt,
  voidReason,
  gymName,
  gymLogoUrl,
  gymContactPhone,
  gymContactEmail,
  gymAddressLine,
  gymCity,
  gymState,
  gymPostalCode,
  gymCountry,
  planName,
  nextExpiryOn,
  baseAmountMinor,
  gstPercent,
  gstAmountMinor,
  balanceDueMinor,
  autoWhatsAppReceipts,
  autoReceiptStatus,
  autoOpen,
}: {
  children: React.ReactNode;
  className?: string;
  /** Whether this gym currently has automatic WhatsApp receipts genuinely
   * available — connected number + Auto Notifications on + credit to spend,
   * resolved SERVER-side by resolveAutoNotificationState on the page that
   * renders this sheet, never guessed at in the browser. Purely presentational:
   * it controls the separate automatic-delivery status; manual share actions
   * remain available regardless. The backend independently decides whether
   * to actually send. */
  autoWhatsAppReceipts?: boolean;
  /** This payment's own automatic-receipt row status, when one exists. */
  autoReceiptStatus?: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped" | null;
  memberName: string;
  memberPhone?: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  status: "pending_confirmation" | "succeeded" | "cancelled" | "refunded" | "voided";
  reference: string | null;
  note?: string | null;
  paidAt: string;
  /** payments.created_at — when this row was actually entered, distinct
   * from paidAt (see receipt-data.ts). Optional so every existing call site
   * keeps compiling; the "Recorded" row just doesn't appear without it. */
  createdAt?: string | null;
  /** The branch's own timezone, for resolving paidAt/createdAt to calendar
   * days (see receipt-data.ts). */
  timeZone?: string | null;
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
  canEdit?: boolean;
  canVoid?: boolean;
  editedAt?: string | null;
  voidReason?: string | null;
  /** Gym profile fields for the branded receipt (name, contact, address) —
   * see receipt-data.ts. Falls back to "MyFitDesk" if the caller doesn't
   * have the org loaded (should always be provided in practice; every real
   * call site has ctx.organization on hand). */
  gymName?: string;
  gymLogoUrl?: string | null;
  gymContactPhone?: string | null;
  gymContactEmail?: string | null;
  gymAddressLine?: string | null;
  gymCity?: string | null;
  gymState?: string | null;
  gymPostalCode?: string | null;
  gymCountry?: string | null;
  planName?: string | null;
  nextExpiryOn?: string | null;
  /** migration 0058 — present only for a payment against a GST-enabled
   * plan; see receipt-data.ts's own doc comment. */
  baseAmountMinor?: number | null;
  gstPercent?: number | null;
  gstAmountMinor?: number | null;
  /** What's still owed on the membership this payment paid toward, after
   * this payment — resolved server-side by the page rendering this sheet
   * (payment-context.ts's outstandingMinor, or the same subtraction from
   * subscription_paid_minor). Omitted/0/null shows no "Balance due" row. */
  balanceDueMinor?: number | null;
  /** Opens this sheet immediately on mount — used to deep-link straight to
   * one payment's receipt from a notification card (`?openPayment=`, see
   * targets.ts). Read only once, at mount: this is a one-time "arrived
   * here for this receipt" signal, not a controlled `open` prop. */
  autoOpen?: boolean;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(() => Boolean(autoOpen));
  const [sharePending, setSharePending] = useState(false);
  const [sendPending, setSendPending] = useState(false);
  const [downloadPending, setDownloadPending] = useState(false);
  const [linkPending, setLinkPending] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkUrl, setLinkUrl] = useState<string | null>(paymentLinkUrl ?? null);

  // A receipt is the backend's job only when there is genuinely a succeeded
  // payment, a member to send it to, and the gym is set up for it. Anything
  // else — a pending or refunded payment, a member with no phone on file —
  // keeps the manual actions, because nothing automatic will ever fire for it.
  //
  // The server-rendered status is only a starting point: sent → delivered →
  // read arrive later via Meta's webhook, so while the sheet is open the
  // status is polled and the latest value wins over the prop.
  const [liveStatus, setLiveStatus] = useState<typeof autoReceiptStatus>(autoReceiptStatus ?? null);
  const [prevPropStatus, setPrevPropStatus] = useState(autoReceiptStatus ?? null);
  if ((autoReceiptStatus ?? null) !== prevPropStatus) {
    setPrevPropStatus(autoReceiptStatus ?? null);
    setLiveStatus(autoReceiptStatus ?? null);
  }
  const currentStatus = liveStatus;

  const pollable =
    open &&
    Boolean(paymentId) &&
    status === "succeeded" &&
    (Boolean(autoWhatsAppReceipts) || Boolean(currentStatus)) &&
    currentStatus !== "read" &&
    currentStatus !== "failed" &&
    currentStatus !== "skipped";

  useEffect(() => {
    if (!pollable || !paymentId) return;
    let cancelled = false;
    let attempts = 0;
    const tick = async () => {
      attempts += 1;
      const next = await getAutoReceiptStatus(paymentId);
      if (!cancelled && next) setLiveStatus(next);
    };
    void tick();
    const id = setInterval(() => {
      // ~3 minutes is far longer than a send + delivery receipt takes; past
      // that, stop rather than poll a sheet someone left open forever.
      if (attempts >= 60) {
        clearInterval(id);
        return;
      }
      void tick();
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [pollable, paymentId]);

  const autoReceiptFailed = currentStatus === "failed" || currentStatus === "skipped";
  const showAutomaticStatus =
    Boolean(currentStatus) ||
    (Boolean(autoWhatsAppReceipts) && status === "succeeded" && Boolean(memberPhone));

  const data: ReceiptData = useMemo(
    () =>
      buildReceiptData({
        gymName: gymName ?? "MyFitDesk",
        gymLogoUrl,
        gymContactPhone,
        gymContactEmail,
        gymAddressLine,
        gymCity,
        gymState,
        gymPostalCode,
        gymCountry,
        memberName,
        memberPhone,
        amountMinor,
        currency,
        method,
        status,
        reference,
        paidAt,
        createdAt,
        timeZone,
        covers,
        branchName,
        collectedByName,
        provider,
        providerMetadata,
        invoiceNumber,
        planName,
        nextExpiryOn,
        baseAmountMinor,
        gstPercent,
        gstAmountMinor,
        balanceDueMinor,
      }),
    [
      gymName,
      gymLogoUrl,
      gymContactPhone,
      gymContactEmail,
      gymAddressLine,
      gymCity,
      gymState,
      gymPostalCode,
      gymCountry,
      memberName,
      memberPhone,
      amountMinor,
      currency,
      method,
      status,
      reference,
      paidAt,
      createdAt,
      timeZone,
      covers,
      branchName,
      collectedByName,
      provider,
      providerMetadata,
      invoiceNumber,
      planName,
      nextExpiryOn,
      baseAmountMinor,
      gstPercent,
      gstAmountMinor,
      balanceDueMinor,
    ],
  );

  /** Generates the receipt image. Never regenerates from scratch inside a
   * single click — each handler calls this once — and always surfaces a
   * clean message on failure rather than a raw error. */
  async function prepareReceiptFile(): Promise<File> {
    // Yield one frame first so the "Preparing…" label actually paints
    // before the (fast, but synchronous) canvas draw runs.
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    const rendered = await renderReceiptPng(data);
    return new File([rendered.blob], rendered.filename, { type: "image/png" });
  }

  async function handleShare() {
    if (sharePending) return;
    setSharePending(true);
    try {
      const file = await prepareReceiptFile();
      const text = buildReceiptMessage(data, { attached: true });

      if (canShareFile(file)) {
        try {
          await navigator.share({ files: [file], title: "Payment receipt", text });
          toast.success("Receipt shared.");
        } catch (err) {
          if (isUserCancelled(err)) return;
          downloadFile(file);
          toast.success("Receipt downloaded.");
        }
      } else {
        downloadFile(file);
        toast.success("Receipt downloaded.");
      }
    } catch {
      toast.error("Unable to generate receipt. Please try again.");
    } finally {
      setSharePending(false);
    }
  }

  async function handleSendToMember() {
    if (sendPending) return;
    if (!memberPhone) {
      toast.error("Member does not have a valid phone number.");
      return;
    }
    setSendPending(true);
    try {
      const file = await prepareReceiptFile();
      const waText = buildReceiptMessage(data, { attached: true });
      if (canShareFile(file)) {
        try {
          // Browsers cannot combine a file attachment with a wa.me URL.
          // The native share sheet is the only credit-free path that hands
          // the real PNG to WhatsApp; the user selects the member's chat.
          await navigator.share({ files: [file], title: `Receipt for ${memberName}`, text: waText });
          toast.success("Receipt image shared.");
          return;
        } catch (err) {
          if (isUserCancelled(err)) return;
          // Restore the pre-regression fallback: if the browser advertises
          // file sharing but WhatsApp/the OS rejects it, download the PNG
          // and open the member's chat instead of dropping the image.
        }
      }
      // Desktop/file-share fallback: keep the specific member targeting,
      // but be explicit that wa.me cannot attach a local file automatically.
      downloadFile(file);
      const digits = memberPhone.replace(/[^0-9]/g, "");
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(buildReceiptMessage(data, { attached: false }))}`, "_blank", "noopener,noreferrer");
      toast.success("Receipt image downloaded — attach it in the member's WhatsApp chat.");
    } catch {
      toast.error("Unable to generate receipt. Please try again.");
    } finally {
      setSendPending(false);
    }
  }

  async function handleDownload() {
    if (downloadPending) return;
    setDownloadPending(true);
    try {
      downloadFile(await prepareReceiptFile());
      toast.success("Receipt downloaded.");
    } catch {
      toast.error("Unable to generate receipt. Please try again.");
    } finally {
      setDownloadPending(false);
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
      const text = `Hi ${memberName}, please pay ${data.payment.amountLabel} using this link: ${result.url}`;
      window.open(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(result.url);
    }
  }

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
            ? "Payment recorded"
            : status === "pending_confirmation"
              ? "Payment pending"
              : status === "refunded"
                ? "Payment refunded"
                : status === "voided"
                  ? "Payment voided"
                : "Payment cancelled"
        }
        title="Receipt"
      >
        <ReceiptPreview data={data} />

        {editedAt || (status === "voided" && voidReason) ? (
          <div className="flex flex-col gap-1 border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[11.5px] text-mute">
            {editedAt ? <span className="font-semibold text-ink">Edited · retained in audit history</span> : null}
            {status === "voided" && voidReason ? (
              <span>
                <strong className="text-ink">Void reason:</strong> {voidReason}
              </span>
            ) : null}
          </div>
        ) : null}

        {showAutomaticStatus ? (
          <div className="flex flex-col gap-1 border-[1.5px] border-line bg-sand/40 px-3 py-2.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              WhatsApp receipt
            </span>
            <span className="text-[12px] font-semibold">
              {AUTO_RECEIPT_LABEL[currentStatus ?? "pending"]}
              {currentStatus === "sent" || currentStatus === "delivered" || currentStatus === "read"
                ? ` to ${memberName.split(" ")[0]}`
                : ""}
            </span>
          </div>
        ) : null}

        {status !== "voided" ? (
          <div className="flex flex-col gap-2">
            {autoReceiptFailed ? (
              // Automatic sending is on but this one didn't land, so the
              // manual path comes back rather than leaving a dead end.
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[11.5px] font-medium text-accent">
                Payment recorded successfully. The receipt could not be sent automatically via WhatsApp
                {currentStatus === "skipped" ? " — you may be out of WhatsApp credits." : "."} Share it
                manually below.
              </p>
            ) : null}
            <button
              type="button"
              disabled={sharePending}
              onClick={handleShare}
              className="press-scale flex items-center justify-center border-[1.5px] border-ink py-3 text-[12.5px] font-bold text-ink disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={ShareIcon} pending={sharePending}>
                {sharePending ? "Preparing receipt…" : "Share via WhatsApp"}
              </ButtonLabel>
            </button>
            {memberPhone ? (
              // Always available: this is a user-initiated WhatsApp share, not a
              // Cloud API message, so it costs no credits and never touches the
              // automatic-receipt row. Automatic delivery is a separate feature.
              <button
                type="button"
                disabled={sendPending}
                onClick={handleSendToMember}
                className="press-scale flex items-center justify-center py-1 text-center text-[11.5px] font-bold text-accent underline underline-offset-2 disabled:pointer-events-none disabled:opacity-60"
              >
                <ButtonLabel icon={SendIcon} pending={sendPending}>
                  {sendPending ? "Preparing receipt…" : "WhatsApp Member"}
                </ButtonLabel>
              </button>
            ) : null}
            <button
              type="button"
              disabled={downloadPending}
              onClick={handleDownload}
              className="press-scale flex items-center justify-center py-1 text-center text-[11.5px] font-bold text-mute underline underline-offset-2 disabled:pointer-events-none disabled:opacity-60"
            >
              <ButtonLabel icon={ExportIcon} pending={downloadPending}>
                {downloadPending ? "Preparing receipt…" : "Download Receipt"}
              </ButtonLabel>
            </button>
          </div>
        ) : (
          <p className="border-[1.5px] border-line bg-sand/40 px-3 py-2 text-[11.5px] text-mute">
            This payment was voided and is retained for audit only. It is not a valid receipt.
          </p>
        )}

        {status === "pending_confirmation" && gatewayConnected && paymentId && canConfirm ? (
          // Collect now, in the room: Standard Checkout's modal. Owner-only,
          // because settling it writes to payments, which RLS restricts to
          // an owner (payments_confirm_owner, migration 0025) — staff use
          // the payment link below instead, which the webhook settles.
          <RazorpayCheckoutButton
            paymentId={paymentId}
            amountLabel={data.payment.amountLabel}
            onSettled={() => setOpen(false)}
          />
        ) : null}

        {status === "pending_confirmation" && gatewayConnected && paymentId ? (
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              disabled={linkPending}
              onClick={handleSendLink}
              className="flex items-center justify-center bg-hi py-3 text-[13px] font-bold text-ink transition hover:bg-ink hover:text-hi disabled:opacity-60"
            >
              <ButtonLabel icon={PaymentLinkIcon} pending={linkPending}>
                {linkPending ? "Sending…" : linkUrl ? "Send payment link again" : "Send payment link"}
              </ButtonLabel>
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
                icon={RejectIcon}
                pendingLabel="Rejecting…"
                className="w-full border-[1.5px] border-line py-3 text-[12.5px] font-bold text-mute transition hover:border-accent hover:text-accent"
              >
                Reject
              </SubmitButton>
            </form>
            <form action={confirmAction} className="flex-[2]">
              <input type="hidden" name="paymentId" value={paymentId} />
              <SubmitButton
                icon={ConfirmIcon}
                pendingLabel="Confirming…"
                className="w-full bg-hi py-3 text-[13px] font-bold text-ink transition hover:bg-ink hover:text-hi"
              >
                Confirm payment
              </SubmitButton>
            </form>
          </div>
        ) : null}

        {canRefund && status === "succeeded" && paymentId && refundAction ? (
          <RefundPaymentPanel paymentId={paymentId} refundAction={refundAction} />
        ) : null}

        {status === "succeeded" && provider === null && paymentId ? (
          <PaymentManagementPanel
            paymentId={paymentId}
            amountMinor={amountMinor}
            method={method}
            paidAt={paidAt}
            timeZone={timeZone}
            reference={reference}
            note={note}
            canEdit={Boolean(canEdit)}
            canVoid={Boolean(canVoid)}
          />
        ) : null}
      </Sheet>
    </>
  );
}
