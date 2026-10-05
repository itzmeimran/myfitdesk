import type { CreditTransactionPage, CreditUsageSummary } from "@/features/whatsapp/credit-history";
import { CreditLedgerTable } from "./CreditLedgerTable";
import { HistoryPager } from "./HistoryPager";

export function CreditHistoryList({ result, label, summary, purchases = false }: {
  result: CreditTransactionPage; label: string; summary?: CreditUsageSummary; purchases?: boolean;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-[13px] font-bold">{purchases ? "Credit purchases" : "Credit ledger"}</h2>
        <p className="text-[11px] text-mute">{label}</p>
      </div>
      {summary ? (
        <>
          <dl className="grid grid-cols-3 divide-x divide-line border-[1.5px] border-line bg-paper">
            {[{ label: "Credits used", value: summary.used }, { label: "Refunded", value: summary.refunded }, { label: "Net usage", value: summary.netUsed }].map((item) => (
              <div key={item.label} className="min-w-0 px-3 py-3">
                <dt className="text-[10px] text-mute">{item.label}</dt>
                <dd className="mt-1 text-[16px] font-bold tabular-nums">{item.value.toLocaleString("en-IN")}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[11px] text-mute">Totals cover the whole period. Refunds are counted when credits were returned, including refunds for earlier messages.</p>
        </>
      ) : null}
      <div>
        <CreditLedgerTable transactions={result.transactions} purchases={purchases} />
        <HistoryPager page={result.page} pageSize={result.pageSize} total={result.total} />
      </div>
    </section>
  );
}
