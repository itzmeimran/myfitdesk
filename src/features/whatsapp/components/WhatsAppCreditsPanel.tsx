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
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">WhatsApp credits</span>

      <div className="grid grid-cols-3 gap-x-3 gap-y-2.5 text-[12.5px]">
        <Field label="Balance" value={String(summary.balance)} />
        <Field label="Purchased" value={String(summary.purchasedTotal)} />
        <Field label="Used" value={String(summary.usedTotal)} />
      </div>

      <p className="text-[11px] leading-relaxed text-mute">
        Every WhatsApp message costs credits — a utility message (renewal/expiry/payment notices)
        costs 1, a marketing message costs more. Sending stops with a clear error once the balance
        runs out.
      </p>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className="text-[15px] font-bold">{value}</span>
    </div>
  );
}
