import { Badge, type BadgeTone } from "@/components/Badge";
import { formatMinor } from "@/core/money/format";
import {
  SALE_INVOICE_STATUS_LABEL,
  customerLabel,
  lineGrossMinor,
  saleDateLabel,
  salePaymentLabel,
  sellerMonogram,
  type SaleInvoiceStatus,
  type SaleInvoiceView,
} from "../invoice-model";

const STATUS_TONE: Record<SaleInvoiceStatus, BadgeTone> = {
  paid: "success",
  partly_refunded: "warning",
  refunded: "danger",
};

/**
 * The product-sale invoice, drawn from the same `SaleInvoiceView` the PDF is.
 * A plain server-renderable component (no state, no hooks) so the page can
 * render it and the Print action can clone the very same markup.
 *
 * Below `sm` the Qty and Unit price columns fold into a second line under the
 * item name, so nothing ever needs horizontal scrolling on a phone.
 */
export function InvoiceDocument({ view }: { view: SaleInvoiceView }) {
  const money = (minor: number) => formatMinor(minor, view.currency);
  const contact = [view.customer.code, view.customer.phone].filter(Boolean).join(" · ");
  return (
    <article
      data-invoice-document
      className="mx-auto w-full max-w-[680px] border-[1.5px] border-line bg-paper px-5 py-6 text-ink sm:px-9 sm:py-9"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-start gap-3.5">
          <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center overflow-hidden bg-ink font-display text-[15px] text-paper">
            {view.seller.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- logo URLs are stored absolute; next/image would add a cache layer for no gain
              <img src={view.seller.logoUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              sellerMonogram(view.seller.name)
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="break-words font-display text-[16px] leading-tight">{view.seller.name}</h1>
            {view.seller.tagline ? (
              <p className="break-words text-[12.5px] leading-snug text-ink2">{view.seller.tagline}</p>
            ) : null}
            {view.seller.addressLines.map((line) => (
              <p key={line} className="break-words text-[11.5px] leading-snug text-mute">{line}</p>
            ))}
            {view.seller.contactLine ? <p className="break-words text-[11.5px] leading-snug text-mute">{view.seller.contactLine}</p> : null}
          </div>
        </div>

        <div className="flex flex-col items-start gap-1.5 sm:items-end sm:text-right">
          <Badge tone={STATUS_TONE[view.status]}>{SALE_INVOICE_STATUS_LABEL[view.status]}</Badge>
          <p className="mt-1 text-[13px] font-bold">Invoice # {view.invoiceNumber}</p>
          <p className="text-[11.5px] text-mute">Date: {saleDateLabel(view.saleDate)}</p>
        </div>
      </header>

      <hr className="my-6 border-line" />

      <section className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-mute2">Billed to</span>
          <p className="break-words text-[14px] font-bold">{customerLabel(view.customer)}</p>
          {contact ? <p className="break-words text-[12px] text-mute">{contact}</p> : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[9.5px] font-bold uppercase tracking-[0.16em] text-mute2">Payment</span>
          <p className="text-[12.5px] text-mute">
            {salePaymentLabel(view.paymentMethod)} · {money(view.totalMinor)} paid
          </p>
        </div>
      </section>

      <section className="mt-7" aria-label="Items">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b-[1.5px] border-mute2 pb-2 text-[9.5px] font-bold uppercase tracking-[0.16em] text-mute2 sm:grid-cols-[minmax(0,1fr)_44px_104px_104px]">
          <span>Item</span>
          <span className="hidden text-right sm:block">Qty</span>
          <span className="hidden text-right sm:block">Unit price</span>
          <span className="text-right">Amount</span>
        </div>
        <ul>
          {view.lines.map((line) => {
            const notes = [
              line.discountMinor > 0 ? `Discount −${money(line.discountMinor)}` : null,
              line.gstAmountMinor > 0 ? `${line.gstPercent !== null ? `GST ${line.gstPercent}%` : "GST"} ${money(line.gstAmountMinor)}` : null,
            ].filter((note): note is string => note !== null);
            return (
              <li
                key={line.saleId}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-line py-3.5 sm:grid-cols-[minmax(0,1fr)_44px_104px_104px]"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="break-words text-[13px] font-bold">{line.productName}</span>
                  <span className="text-[11.5px] text-mute sm:hidden">
                    {line.quantity} × {money(line.unitPriceMinor)}
                  </span>
                  {notes.length > 0 ? <span className="text-[11px] text-mute2">{notes.join(" · ")}</span> : null}
                </div>
                <span className="hidden text-right text-[13px] tabular-nums sm:block">{line.quantity}</span>
                <span className="hidden text-right text-[13px] tabular-nums sm:block">{money(line.unitPriceMinor)}</span>
                <span className="text-right text-[13px] font-bold tabular-nums">{money(lineGrossMinor(line))}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <dl className="ml-auto mt-5 flex w-full flex-col gap-2 text-[12.5px] sm:w-[300px]">
        <div className="flex justify-between gap-4 text-mute">
          <dt>Subtotal</dt>
          <dd className="tabular-nums">{money(view.subtotalMinor)}</dd>
        </div>
        {view.discountMinor > 0 ? (
          <>
            <div className="flex justify-between gap-4 text-mute">
              <dt>Discount</dt>
              <dd className="tabular-nums">−{money(view.discountMinor)}</dd>
            </div>
            <div className="flex justify-between gap-4 text-mute">
              <dt>Amount after discount</dt>
              <dd className="tabular-nums">{money(view.subtotalMinor - view.discountMinor)}</dd>
            </div>
          </>
        ) : null}
        {view.gstMinor > 0 ? (
          <div className="flex justify-between gap-4 text-mute">
            <dt>GST</dt>
            <dd className="tabular-nums">{money(view.gstMinor)}</dd>
          </div>
        ) : null}
        <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-line pt-2.5">
          <dt className="text-[13px] font-bold">Total Paid</dt>
          <dd className="font-display text-[20px] leading-none tabular-nums text-[#2f6a3d]">{money(view.totalMinor)}</dd>
        </div>
        {view.refundedMinor > 0 ? (
          <div className="flex justify-between gap-4 text-mute">
            <dt>Refunded</dt>
            <dd className="tabular-nums">−{money(view.refundedMinor)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-4 text-[11.5px] text-mute">
          <dt>Balance remaining</dt>
          <dd className="tabular-nums">{money(0)}</dd>
        </div>
      </dl>

      {view.notes ? <p className="mt-5 break-words text-[11.5px] text-mute">Note: {view.notes}</p> : null}

      <footer className="mt-8 flex flex-col gap-1 border-t border-line pt-4">
        <p className="text-[12px] font-bold">Thank you for shopping with {view.seller.name}.</p>
        <p className="text-[11px] text-mute">Generated electronically with MyFitDesk. No signature required.</p>
      </footer>
    </article>
  );
}
