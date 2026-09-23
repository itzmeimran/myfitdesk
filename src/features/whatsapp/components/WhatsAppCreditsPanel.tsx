import { KpiStrip } from "@/components/KpiBand";
import type { WhatsAppCreditSummary, WhatsAppCreditRates } from "@/features/whatsapp/credits";

/**
 * Balance / purchased / used at a glance, plus the real per-category
 * pricing — read from `whatsapp_credit_rates` (via `rates`), never a
 * hardcoded string. This used to say "a utility message costs 1, a
 * marketing message costs more" as a literal sentence in this component,
 * which would have silently drifted the moment anyone changed the rates
 * table (spec section 13's "avoid maintaining separate frontend pricing
 * values that can become inconsistent" — found and fixed in this pass).
 * The buyable packages and the transaction history live in their own
 * components below this one on the WhatsApp Overview tab
 * (`WhatsAppCreditCheckout` and `WhatsAppCreditTransactionsList`).
 */
export function WhatsAppCreditsPanel({
  summary,
  rates,
}: {
  summary: WhatsAppCreditSummary;
  rates: WhatsAppCreditRates;
}) {
  return (
    <div className="flex flex-col gap-3">
      <KpiStrip
        items={[
          { label: "Balance", value: summary.balance.toLocaleString("en-IN") },
          { label: "Purchased", value: summary.purchasedTotal.toLocaleString("en-IN") },
          { label: "Used", value: summary.usedTotal.toLocaleString("en-IN") },
        ]}
      />
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <PriceRow label="Utility messages" hint="Renewal, expiry and payment notices" credits={rates.utility} />
        <PriceRow label="Marketing messages" hint="Promotional or bulk campaign content" credits={rates.marketing} />
      </div>
      <p className="text-[11px] leading-relaxed text-mute">
        Every message costs credits at send time. Sending stops with a clear error once the balance runs out —
        nothing is ever sent on credit.
      </p>
    </div>
  );
}

function PriceRow({ label, hint, credits }: { label: string; hint: string; credits: number }) {
  return (
    <div className="flex items-center justify-between gap-2 border-[1.5px] border-line px-3 py-2.5">
      <div className="flex flex-col">
        <span className="text-[12px] font-bold text-ink">{label}</span>
        <span className="text-[10.5px] text-mute">{hint}</span>
      </div>
      <span className="whitespace-nowrap font-display text-[15px] text-ink">
        {credits}
        <span className="ml-1 text-[10px] font-bold uppercase tracking-[0.08em] text-mute">
          /msg
        </span>
      </span>
    </div>
  );
}
