import { SectionHeading } from "@/components/SectionHeading";
import type { WhatsAppCreditRates } from "../../credits";

/**
 * What one message costs, in MyFitDesk credits. The numbers come from
 * `whatsapp_credit_rates`, never a literal in this file. Deliberately shows no
 * rupee-per-credit, no provider cost and no margin — an owner only needs to
 * know how many credits a message uses.
 */
export function CreditPricing({ rates }: { rates: WhatsAppCreditRates | null }) {
  if (!rates) return null;

  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <SectionHeading label="Message costs" />
      <div className="flex flex-col border-[1.5px] border-line">
        <PriceRow
          label="Utility messages"
          hint="Expiry reminders, payment receipts and renewal notices"
          credits={rates.utility}
        />
        <PriceRow label="Marketing messages" hint="Promotions, offers and campaigns" credits={rates.marketing} />
      </div>
      <p className="text-[11px] leading-relaxed text-mute">
        Credits are used when a message is sent. Sending pauses when your balance runs out — nothing is ever sent on
        credit.
      </p>
    </div>
  );
}

function PriceRow({ label, hint, credits }: { label: string; hint: string; credits: number }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b-[1.5px] border-line px-3.5 py-2.5 last:border-b-0">
      <div className="flex min-w-0 flex-col">
        <span className="text-[12.5px] font-bold text-ink">{label}</span>
        <span className="text-[11px] leading-snug text-mute">{hint}</span>
      </div>
      <span className="whitespace-nowrap font-display text-[16px] text-ink">
        {credits}
        <span className="ml-1 text-[10px] font-bold uppercase tracking-[0.08em] text-mute">
          credit{credits === 1 ? "" : "s"}/msg
        </span>
      </span>
    </div>
  );
}
