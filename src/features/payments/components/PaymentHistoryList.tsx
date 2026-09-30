"use client";

import { useState } from "react";
import { ReceiptSheet } from "./ReceiptSheet";
import { formatMinor } from "@/core/money/format";
import { PrevPageIcon, NextPageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";

export type PaymentHistoryEntry = {
  id: string;
  title: string;
  subtitle: string;
  amountMinor: number;
  currency: string;
  method: string;
  status: "pending_confirmation" | "succeeded" | "cancelled" | "refunded" | "voided";
  reference: string | null;
  note: string | null;
  editedAt: string | null;
  voidReason: string | null;
  paidAt: string;
  createdAt: string;
  covers: string | null;
  branchName: string | null;
  collectedByName: string | null;
  provider: "razorpay" | "phonepe" | null;
  providerMetadata: Record<string, unknown> | null;
  invoiceNumber: string | null;
  baseAmountMinor: number | null;
  gstPercent: number | null;
  gstAmountMinor: number | null;
  paymentLinkUrl: string | null;
  planName: string | null;
  nextExpiryOn: string | null;
  balanceDueMinor: number | null;
  /** This payment's automatic WhatsApp receipt status, resolved server-side
   * (listAutoReceiptStatuses). Null when no automatic receipt row exists. */
  autoReceiptStatus?: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped" | null;
};

const PAGE_SIZES = [3, 5, 10];

/** A member's payment history: each row opens the same receipt sheet used
 * elsewhere, plus client-side pagination over the (already-fetched) list —
 * there's no need for a real paged query at this scale. */
export function PaymentHistoryList({
  entries,
  memberName,
  memberPhone,
  timeZone,
  gatewayConnected,
  defaultPageSize = 3,
  gymName,
  gymLogoUrl,
  gymContactPhone,
  gymContactEmail,
  gymAddressLine,
  gymCity,
  gymState,
  gymPostalCode,
  gymCountry,
  autoWhatsAppReceipts = false,
  autoOpenPaymentId,
  canEditPayments = false,
  canVoidPayments = false,
}: {
  entries: PaymentHistoryEntry[];
  /** Opens the matching entry's receipt sheet immediately — set from
   * `?openPayment=` when a notification card links straight to one payment.
   * Silently does nothing if the id isn't in this (capped) history list. */
  autoOpenPaymentId?: string | null;
  /** Whether this gym has automatic WhatsApp receipts genuinely available —
   * resolved server-side by resolveAutoNotificationState on the page. */
  autoWhatsAppReceipts?: boolean;
  canEditPayments?: boolean;
  canVoidPayments?: boolean;
  memberName: string;
  memberPhone?: string | null;
  /** The member's own branch timezone — one member has one branch, so one
   * value covers the whole list (see receipt-data.ts for how it's used). */
  timeZone?: string | null;
  gatewayConnected?: boolean;
  defaultPageSize?: number;
  gymName?: string;
  gymLogoUrl?: string | null;
  gymContactPhone?: string | null;
  gymContactEmail?: string | null;
  gymAddressLine?: string | null;
  gymCity?: string | null;
  gymState?: string | null;
  gymPostalCode?: string | null;
  gymCountry?: string | null;
}) {
  const [pageSize, setPageSize] = useState(defaultPageSize);
  // Jump straight to the page holding the deep-linked payment, rather than
  // always starting at page 0 and leaving its ReceiptSheet unmounted (and
  // therefore unable to auto-open) until the person pages forward to it.
  const [page, setPage] = useState(() => {
    if (!autoOpenPaymentId) return 0;
    const index = entries.findIndex((e) => e.id === autoOpenPaymentId);
    return index === -1 ? 0 : Math.floor(index / defaultPageSize);
  });

  const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
  const currentPage = Math.min(page, totalPages - 1);
  const start = currentPage * pageSize;
  const visible = entries.slice(start, start + pageSize);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col">
        {visible.map((entry) => (
          <ReceiptSheet
            key={entry.id}
            className="flex items-center gap-2.5 border-b border-line py-2.5 text-left transition-colors last:border-b-0 hover:bg-sand/40"
            memberName={memberName}
            memberPhone={memberPhone}
            amountMinor={entry.amountMinor}
            currency={entry.currency}
            method={entry.method}
            status={entry.status}
            reference={entry.reference}
            note={entry.note}
            editedAt={entry.editedAt}
            voidReason={entry.voidReason}
            paidAt={entry.paidAt}
            createdAt={entry.createdAt}
            timeZone={timeZone}
            covers={entry.covers}
            branchName={entry.branchName}
            collectedByName={entry.collectedByName}
            provider={entry.provider}
            providerMetadata={entry.providerMetadata}
            invoiceNumber={entry.invoiceNumber}
            autoWhatsAppReceipts={autoWhatsAppReceipts}
            autoReceiptStatus={entry.autoReceiptStatus ?? null}
            baseAmountMinor={entry.baseAmountMinor}
            gstPercent={entry.gstPercent}
            gstAmountMinor={entry.gstAmountMinor}
            paymentLinkUrl={entry.paymentLinkUrl}
            gatewayConnected={gatewayConnected}
            paymentId={entry.id}
            autoOpen={entry.id === autoOpenPaymentId}
            gymName={gymName}
            gymLogoUrl={gymLogoUrl}
            gymContactPhone={gymContactPhone}
            gymContactEmail={gymContactEmail}
            gymAddressLine={gymAddressLine}
            gymCity={gymCity}
            gymState={gymState}
            gymPostalCode={gymPostalCode}
            gymCountry={gymCountry}
            planName={entry.planName}
            nextExpiryOn={entry.nextExpiryOn}
            balanceDueMinor={entry.balanceDueMinor}
            canEdit={canEditPayments}
            canVoid={canVoidPayments}
          >
            <span
              className={`h-8 w-[3px] flex-shrink-0 ${
                entry.status === "pending_confirmation" || entry.status === "voided" ? "bg-accent" : "bg-ink"
              }`}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[13px] font-bold">{entry.title}</span>
              <span className="text-[10.5px] text-mute">{entry.subtitle}</span>
            </span>
            <span className="flex-shrink-0 text-[13px] font-bold">
              {formatMinor(entry.amountMinor, entry.currency)}
            </span>
            <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
          </ReceiptSheet>
        ))}
      </div>

      {entries.length > 0 ? (
        <div className="flex items-center justify-between gap-2.5 text-[11px] text-mute">
          <span>
            {start + 1}–{Math.min(start + pageSize, entries.length)} of {entries.length} payments
          </span>
          <div className="flex items-center gap-2">
            <select
              aria-label="Payments per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(0);
              }}
              className="border-none bg-transparent text-[11px] font-bold text-mute"
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} / page
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={currentPage === 0}
              aria-label="Previous page"
              className="flex h-7 w-7 items-center justify-center border-[1.5px] border-line text-ink disabled:opacity-30"
            >
              <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={currentPage >= totalPages - 1}
              aria-label="Next page"
              className="flex h-7 w-7 items-center justify-center border-[1.5px] border-line text-ink disabled:opacity-30"
            >
              <NextPageIcon size={ICON_SIZE.button} aria-hidden />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
