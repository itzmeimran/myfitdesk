import { formatMinor } from "@/core/money/format";
import type { WhatsAppCreditTransaction } from "@/features/whatsapp/credits";
import { CreditInvoiceLink } from "./CreditInvoiceLink";

const REASON_LABEL: Record<WhatsAppCreditTransaction["reason"], string> = {
  purchase: "Credits purchased",
  consumption: "Message credits used",
  adjustment: "Adjustment",
  refund: "Failed message credits refunded",
};

/**
 * The credit ledger, plain-English — a real payment behind a 'purchase' row
 * shows its rupee amount, everything else shows the credit delta alone
 * (there's no money behind a message send). `+`/`-` marks direction the way
 * a bank statement does: money/credits IN (a purchase, or a positive
 * adjustment) vs. credits OUT (a message consuming the balance).
 */
export function WhatsAppCreditTransactionsList({ transactions, emptyMessage = "No WhatsApp credit activity yet." }: {
  transactions: WhatsAppCreditTransaction[]; emptyMessage?: string;
}) {
  if (transactions.length === 0) {
    return <p className="border-[1.5px] border-line px-3 py-4 text-center text-[12px] text-mute">{emptyMessage}</p>;
  }

  return (
    <ul className="flex flex-col divide-y divide-line border-[1.5px] border-line">
      {transactions.map((tx) => {
        const isCredit = tx.delta > 0;
        return (
          <li key={tx.id} className="flex items-center justify-between gap-3 px-3.5 py-3 transition-colors hover:bg-sand/30">
            <div className="flex flex-col gap-0.5">
              <span className="text-[12.5px] font-bold">{REASON_LABEL[tx.reason]}</span>
              <span className="text-[11px] text-mute">
                {new Date(tx.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
                {tx.amountMinor !== null ? ` · ${formatMinor(tx.amountMinor, tx.currency ?? "INR")}` : ""}
              </span>
              {tx.purchaseId ? <CreditInvoiceLink purchaseId={tx.purchaseId} /> : null}
            </div>
            <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
              <span
                className={`text-[13px] font-bold tabular-nums ${isCredit ? "text-positive" : "text-accent"}`}
              >
                {isCredit ? "+" : "−"}
                {Math.abs(tx.delta).toLocaleString("en-IN")}
              </span>
              <span className="text-[10px] text-mute">Balance {tx.balanceAfter.toLocaleString("en-IN")}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
