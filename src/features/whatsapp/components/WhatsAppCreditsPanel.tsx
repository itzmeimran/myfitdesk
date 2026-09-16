import { KpiStrip } from "@/components/KpiBand";
import type { WhatsAppCreditSummary } from "@/features/whatsapp/credits";

/**
 * Balance / purchased / used at a glance. The buyable packages and the
 * transaction history live in their own components below this one on the
 * WhatsApp settings page (`WhatsAppCreditCheckout` and
 * `WhatsAppCreditTransactionsList`) — this stays a plain summary, since it's
 * a Server Component with nothing to submit.
 */
export function WhatsAppCreditsPanel({ summary }: { summary: WhatsAppCreditSummary }) {
  return (
    <div className="flex flex-col gap-2.5">
      <KpiStrip
        items={[
          { label: "Balance", value: summary.balance.toLocaleString("en-IN") },
          { label: "Purchased", value: summary.purchasedTotal.toLocaleString("en-IN") },
          { label: "Used", value: summary.usedTotal.toLocaleString("en-IN") },
        ]}
      />
      <p className="text-[11px] leading-relaxed text-mute">
        Every WhatsApp message costs credits — a utility message (renewal/expiry/payment notices)
        costs 1, a marketing message costs more. Sending stops with a clear error once the balance
        runs out.
      </p>
    </div>
  );
}
