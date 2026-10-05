import { DownloadIcon } from "@/core/ui/icons";

/**
 * Download the invoice (PDF) for one settled WhatsApp credit purchase.
 * A plain link, not a button: the route answers with an attachment, so the
 * browser's own download UI is the feedback (the same choice the
 * subscription invoice link on the billing page makes).
 */
export function CreditInvoiceLink({ purchaseId }: { purchaseId: string }) {
  return (
    <a
      href={`/api/whatsapp-credit-invoices/${purchaseId}`}
      className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-bold text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
    >
      <DownloadIcon size={12} aria-hidden /> Download invoice
    </a>
  );
}
