"use client";

import { useId, useState } from "react";
import type { StockMovementRow, TransactionRow } from "../queries";
import { Button } from "@/components/Button";
import { formatMinor } from "@/core/money/format";
import { ChevronIcon, ReceiptIcon } from "@/core/ui/icons";
import { ReturnSaleSheet } from "./ReturnSaleSheet";
import { PurchaseReceiptSheet } from "./PurchaseReceiptSheet";

export const MOVEMENT_LABEL: Record<TransactionRow["transaction_type"], string> = {
  purchase: "Purchase received",
  sale: "Sale",
  adjustment: "Correction",
  damaged: "Damaged",
  expired: "Expired",
  return: "Return",
};

const PAYMENT_LABEL: Record<string, string> = {
  upi: "UPI",
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
};

function paymentLabel(method: string | null | undefined): string | null {
  if (!method) return null;
  return PAYMENT_LABEL[method] ?? method.replace(/_/g, " ");
}

/** "8 Oct" — the year only appears once the movement is from another year, so
 * a one-line row stays short without becoming ambiguous. */
function shortDate(iso: string, timeZone: string): string {
  const when = new Date(iso);
  const sameYear =
    when.toLocaleDateString("en-IN", { year: "numeric", timeZone }) ===
    new Date().toLocaleDateString("en-IN", { year: "numeric", timeZone });
  return when.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone,
  });
}

/** A stored calendar date ("2026-10-08") as "8 Oct 2026". Parsed and printed as
 * UTC, so the day never shifts with the timezone of whoever is looking. */
function calendarDate(iso: string): string {
  const when = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function clockTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
}

/** What the movement was *for* — one line, assembled from whatever the row
 * really has, never padded. */
function referenceLine(t: StockMovementRow): string | null {
  const parts: (string | null | undefined)[] =
    t.transaction_type === "purchase"
      ? [t.detail?.reference || t.reason, t.detail?.receipt_path ? "Bill attached" : "No bill"]
      : t.transaction_type === "sale"
        ? [t.detail?.party, paymentLabel(t.detail?.payment_method)]
        : [t.reason];
  const line = parts.filter((part): part is string => Boolean(part)).join(" · ");
  return line || null;
}

type DetailRow = { label: string; value: string };

function detailRows(t: StockMovementRow, currency: string, timeZone: string): DetailRow[] {
  const d = t.detail;
  const rows: DetailRow[] = [];
  const reference = referenceLine(t);
  if (reference) rows.push({ label: "Reference", value: reference });
  if (d?.party && t.transaction_type === "purchase") rows.push({ label: "Supplier", value: d.party.replace(/^Supplier:\s*/, "") });
  if (d?.occurred_on) {
    rows.push({
      label: t.transaction_type === "sale" ? "Sale date" : t.transaction_type === "return" ? "Original sale" : "Received on",
      value: calendarDate(d.occurred_on),
    });
  }
  if (t.transaction_type !== "return" && d?.unit_price_minor !== null && d?.unit_price_minor !== undefined) {
    rows.push({ label: "Unit price", value: formatMinor(d.unit_price_minor, currency) });
  }
  rows.push({ label: "Stock", value: `${t.stock_before} → ${t.stock_after}` });
  if (d?.expiry_date) rows.push({ label: "Batch expiry", value: calendarDate(d.expiry_date) });
  if (t.transaction_type === "purchase") {
    rows.push({ label: "Expense", value: d?.expense_linked ? "Cost linked to expenses" : "No linked expense" });
  }
  if (d?.notes) {
    rows.push({ label: t.transaction_type === "return" ? "Sale notes" : "Notes", value: d.notes });
  }
  rows.push({
    label: "Recorded by",
    value: `${t.actor_name ?? "A former staff member"} · ${clockTime(t.created_at, timeZone)}`,
  });
  return rows;
}

/**
 * Stock history, one line per movement, click a row for the detail ("2e" in the
 * imported Inventory design). The collapsed row answers "what moved, when, for
 * how much"; everything else — reference, unit price, stock before and after,
 * who recorded it — is behind the chevron, with the row's own actions (add a
 * bill to a purchase, return a sale) at the bottom of the open panel.
 */
export function StockHistoryList({
  transactions,
  receiptUrls,
  isOwner,
  currency,
  timeZone,
}: {
  transactions: StockMovementRow[];
  receiptUrls: Record<string, string>;
  isOwner: boolean;
  currency: string;
  timeZone: string;
}) {
  const baseId = useId();
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());

  function toggle(id: number) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (transactions.length === 0) {
    return <p className="border-t-[1.5px] border-ink px-4 py-10 text-center text-[12px] text-mute">No stock movements recorded yet.</p>;
  }

  return (
    <ul className="flex flex-col border-t-[1.5px] border-ink">
      {transactions.map((t) => {
        const expanded = open.has(t.id);
        const panelId = `${baseId}-${t.id}`;
        const gained = t.quantity_change > 0;
        const total = t.detail?.total_minor;
        const receiptUrl = receiptUrls[t.id];
        const canReturn = isOwner && t.transaction_type === "sale" && t.sale;
        const invoiceId = t.transaction_type === "sale" ? t.sale?.invoice_id ?? null : null;
        const canAddBill =
          isOwner && t.reference_table === "inventory_purchases" && t.reference_id && !t.detail?.receipt_path;
        const date = shortDate(t.created_at, timeZone);
        return (
          <li key={t.id} className="border-b border-line">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              onClick={() => toggle(t.id)}
              className="flex w-full items-center gap-3 py-4 text-left transition-colors hover:bg-sand/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink md:gap-4 md:px-1"
            >
              <span
                className={`w-11 flex-shrink-0 font-display text-[15px] leading-none tabular-nums md:w-14 ${
                  gained ? "text-positive" : "text-accent"
                }`}
              >
                {gained ? "+" : ""}
                {t.quantity_change}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[13.5px] font-bold">{MOVEMENT_LABEL[t.transaction_type]}</span>
                <span className="text-[11px] text-mute2 sm:hidden">{date}</span>
              </span>
              <span className="hidden w-20 flex-shrink-0 text-right text-[12px] tabular-nums text-mute sm:block">{date}</span>
              <span className="w-24 flex-shrink-0 text-right font-display text-[13px] tabular-nums md:w-28">
                {total !== null && total !== undefined ? formatMinor(total, currency) : <span className="text-mute2">—</span>}
              </span>
              <ChevronIcon
                size={16}
                aria-hidden
                className={`flex-shrink-0 text-mute2 transition-transform ${expanded ? "rotate-180" : ""}`}
              />
            </button>

            {expanded ? (
              <div id={panelId} className="flex flex-col gap-4 pb-5 pl-[56px] pr-1 md:pl-[72px]">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-[12.5px]">
                  {detailRows(t, currency, timeZone).map((row) => (
                    <div key={row.label} className="contents">
                      <dt className="text-mute2">{row.label}</dt>
                      <dd className="min-w-0 whitespace-normal break-words">{row.value}</dd>
                    </div>
                  ))}
                </dl>
                {receiptUrl || invoiceId || canReturn || canAddBill ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {invoiceId ? (
                      <Button href={`/dashboard/inventory/invoices/${invoiceId}?branch=${t.branch_id}`} variant="secondary" size="sm" icon={ReceiptIcon}>
                        View invoice
                      </Button>
                    ) : null}
                    {receiptUrl ? (
                      <Button href={receiptUrl} target="_blank" variant="secondary" size="sm" icon={ReceiptIcon}>
                        View receipt
                      </Button>
                    ) : null}
                    {canReturn && t.sale ? (
                      <ReturnSaleSheet
                        sale={t.sale}
                        returnedQuantity={t.returned.quantity}
                        returnedBase={t.returned.base}
                        returnedGst={t.returned.gst}
                      />
                    ) : null}
                    {canAddBill && t.reference_id ? <PurchaseReceiptSheet purchaseId={t.reference_id} /> : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
