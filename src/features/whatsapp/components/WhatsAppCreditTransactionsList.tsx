import { formatMinor } from "@/core/money/format";
import type { WhatsAppCreditTransaction } from "@/features/whatsapp/credits";

const REASON_LABEL: Record<WhatsAppCreditTransaction["reason"], string> = {
  purchase: "Credits purchased",
  consumption: "Message sent",
  adjustment: "Adjustment",
};

/**
 * The credit ledger, plain-English — a real payment behind a 'purchase' row
 * shows its rupee amount, everything else shows the credit delta alone
 * (there's no money behind a message send). `+`/`-` marks direction the way
 * a bank statement does: money/credits IN (a purchase, or a positive
 * adjustment) vs. credits OUT (a message consuming the balance).
 */
export function WhatsAppCreditTransactionsList({ transactions }: { transactions: WhatsAppCreditTransaction[] }) {
  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Transactions</span>

      {transactions.length === 0 ? (
        <p className="text-[12px] text-mute">No WhatsApp credit activity yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {transactions.map((tx) => {
            const isCredit = tx.delta > 0;
            return (
              <li key={tx.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[12.5px] font-bold">{REASON_LABEL[tx.reason]}</span>
                  <span className="text-[11px] text-mute">
                    {new Date(tx.createdAt).toLocaleString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                    {tx.amountMinor !== null ? ` · ${formatMinor(tx.amountMinor, tx.currency ?? "INR")}` : ""}
                  </span>
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <span
                    className={`text-[13px] font-bold tabular-nums ${isCredit ? "text-[#0a8a6f]" : "text-accent"}`}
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
      )}
    </div>
  );
}
