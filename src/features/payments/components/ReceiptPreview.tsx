import type { ReceiptData } from "@/features/payments/receipt-data";

/**
 * The in-sheet visual header for a receipt — gym monogram (this app has no
 * gym-logo field, so the two-letter monogram is the same "logo" fallback
 * used everywhere else, e.g. the header's org badge), name/address, and a
 * large total with a status badge. Everything below this in ReceiptSheet
 * (the field-by-field rows, Share/Send actions) is unchanged; this is
 * purely the "this is a real receipt, not a database dump" framing the
 * top of the sheet was missing. The actual shareable artifact is the PNG
 * from receipt-image.ts, which mirrors this same structure.
 */
export function ReceiptPreview({ data }: { data: ReceiptData }) {
  const { gym, payment } = data;
  const isPaid = payment.status === "succeeded";
  const isPending = payment.status === "pending_confirmation";

  return (
    <div className="flex flex-col items-center gap-2.5 border-[1.5px] border-ink bg-paper px-4 py-5 text-center">
      <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center overflow-hidden border-[1.5px] border-ink bg-ink text-[15px] font-bold text-hi">
        {gym.logoUrl ? (
          <img src={gym.logoUrl} alt={`${gym.name} logo`} className="h-full w-full object-contain bg-paper" />
        ) : (
          gym.initials
        )}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="font-display text-[17px] leading-tight tracking-[-0.02em]">{gym.name}</span>
        {gym.addressLabel ? <span className="text-[10px] text-mute2">{gym.addressLabel}</span> : null}
      </span>
      <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-accent">Payment Receipt</span>

      <div className="mt-1 flex w-full flex-col items-center gap-2.5 border-t border-line pt-3.5">
        <span className="font-display text-[27px] tracking-[-0.02em]">{payment.amountLabel}</span>
        <span
          className={`px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] ${
            isPaid
              ? "bg-ink text-hi"
              : isPending
                ? "border-[1.5px] border-accent text-accent"
                : "border-[1.5px] border-mute3 text-mute"
          }`}
        >
          {isPaid ? "✓ Paid" : payment.statusLabel}
        </span>
      </div>
    </div>
  );
}
