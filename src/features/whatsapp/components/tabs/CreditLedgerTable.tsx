import type { CreditHistoryTransaction } from "@/features/whatsapp/credit-history";
import { formatMinor } from "@/core/money/format";
import { CreditInvoiceLink } from "../CreditInvoiceLink";

const ACTIVITY: Record<CreditHistoryTransaction["reason"], string> = {
  purchase: "Credits purchased", consumption: "Message credits deducted",
  refund: "Failed message credits returned", adjustment: "Credit adjustment",
};

function timestamp(value: string) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

export function CreditLedgerTable({ transactions, purchases = false }: {
  transactions: CreditHistoryTransaction[]; purchases?: boolean;
}) {
  if (!transactions.length) return <p className="border-[1.5px] border-line px-3 py-4 text-center text-[12px] text-mute">
    {purchases ? "No credit purchases in this period." : "No credit transactions in this period."}
  </p>;
  return (
    <div className="overflow-x-auto border-[1.5px] border-line bg-paper">
      <table className="w-full min-w-[700px] border-collapse text-left">
        <caption className="sr-only">WhatsApp credit {purchases ? "purchases" : "ledger"}. All dates and times are in IST.</caption>
        <thead className="bg-sand/60 text-[9.5px] font-bold uppercase tracking-[0.08em] text-mute">
          <tr>
            <th scope="col" className="px-3.5 py-2.5">Date &amp; time (IST)</th>
            <th scope="col" className="px-3.5 py-2.5">Activity</th>
            <th scope="col" className="px-3.5 py-2.5 text-right">Credits</th>
            <th scope="col" className="px-3.5 py-2.5 text-right">Balance after</th>
            <th scope="col" className="px-3.5 py-2.5">Outcome</th>
          </tr>
        </thead>
        <tbody className="text-[12px]">
          {transactions.map((tx) => {
            const returned = tx.reason === "refund" || Boolean(tx.refundedAt);
            const outcome = tx.reason === "consumption" ? tx.refundedAt ? "Refunded" : "Deducted"
              : tx.reason === "refund" ? "Returned" : tx.delta > 0 ? "Added" : "Deducted";
            return (
              <tr key={tx.id} className="border-t border-line/70 hover:bg-sand/30">
                <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-mute">{timestamp(tx.createdAt)}</td>
                <td className="px-3.5 py-3">
                  <p className="font-semibold">{ACTIVITY[tx.reason]}</p>
                  {tx.amountMinor !== null ? <p className="mt-0.5 text-[10.5px] text-mute">Paid {formatMinor(tx.amountMinor, tx.currency ?? "INR")}</p> : null}
                  {tx.purchaseId ? <CreditInvoiceLink purchaseId={tx.purchaseId} /> : null}
                  {tx.originalDebitAt ? <p className="mt-0.5 text-[10.5px] text-mute">For deduction on {timestamp(tx.originalDebitAt)}</p> : null}
                </td>
                <td className={`whitespace-nowrap px-3.5 py-3 text-right font-bold tabular-nums ${tx.delta > 0 ? "text-positive" : "text-accent"}`}>
                  {tx.delta > 0 ? "+" : "−"}{Math.abs(tx.delta).toLocaleString("en-IN")}
                </td>
                <td className="px-3.5 py-3 text-right font-medium tabular-nums">{tx.balanceAfter.toLocaleString("en-IN")}</td>
                <td className="px-3.5 py-3">
                  <span className={`inline-block px-2 py-1 text-[10px] font-bold ${returned || tx.delta > 0 ? "bg-positive/10 text-positive" : "bg-sand text-mute"}`}>{outcome}</span>
                  {tx.refundedAt ? <p className="mt-1 text-[10.5px] text-mute">Returned {timestamp(tx.refundedAt)}</p> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
