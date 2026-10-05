import { createClient } from "@/core/db/server-client";
import { listCreditTransactionPage, type CreditTransactionPage } from "@/features/whatsapp/credit-history";
import { SectionHeading } from "@/components/SectionHeading";
import { WhatsAppCreditTransactionsList } from "../WhatsAppCreditTransactionsList";
import { HistoryPager } from "../tabs/HistoryPager";
import Link from "next/link";

export async function PurchaseHistorySection({ organizationId, page }: { organizationId: string; page: number }) {
  let result: CreditTransactionPage | null = null;
  try {
    result = await listCreditTransactionPage(await createClient(), organizationId, { record: "purchases" }, page, 5);
  } catch (error) {
    console.error("WhatsApp purchase history failed to load", error);
  }
  return (
    <section id="purchase-history" className="flex flex-col gap-3.5">
      <SectionHeading label="Credit purchase history" note={result ? `${result.total} purchase${result.total === 1 ? "" : "s"}` : undefined} />
      <p className="text-[12px] text-mute">Your completed credit purchases, newest first. Dates and times are in IST.</p>
      {result ? (
        <div>
          <WhatsAppCreditTransactionsList transactions={result.transactions} emptyMessage="No credit purchases yet. Your completed purchases will appear here." />
          {result.total > result.pageSize ? (
            <HistoryPager page={result.page} pageSize={result.pageSize} total={result.total} pageKey="purchasePage" tab="overview" anchor="purchase-history" />
          ) : null}
        </div>
      ) : (
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">We couldn&apos;t load your purchases just now. Refresh to try again.</p>
      )}
      <Link href="/dashboard/whatsapp?tab=history&record=purchases&period=this_month"
        className="self-start text-[11px] font-semibold text-accent underline underline-offset-2">Filter purchases by date</Link>
    </section>
  );
}
