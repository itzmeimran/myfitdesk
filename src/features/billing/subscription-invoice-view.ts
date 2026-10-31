import { describeInstrument } from "@/features/payment-gateway/instrument";
import {
  invoiceAmountLabel,
  invoiceDateLabel,
  type InvoiceParty,
  type InvoiceView,
} from "@/features/billing/invoice-pdf";

/** The columns of `platform_payments` a subscription invoice is drawn from. */
export const SUBSCRIPTION_INVOICE_COLUMNS =
  "id, amount_minor, currency, status, invoice_number, paid_at, period_start, period_end, provider_payment_id, provider_metadata, initiated_by, platform_packages(name, billing_period)";

export type SubscriptionInvoiceRow = {
  amount_minor: number;
  currency: string;
  paid_at: string | null;
  period_start: string | null;
  period_end: string | null;
  provider_payment_id: string | null;
  provider_metadata: unknown;
  platform_packages: { name: string; billing_period: string } | null;
};

function capitalize(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * The subscription invoice (the "MyFitDesk Invoice" design) for one settled
 * `platform_payments` row. The download route and the WhatsApp purchase
 * confirmation both call this, so the PDF a gym owner is sent is the very
 * document the Subscription page's Download button hands out.
 */
export function buildSubscriptionInvoiceView(
  party: InvoiceParty,
  row: SubscriptionInvoiceRow,
  invoiceNumber: string,
): InvoiceView {
  const instrument = describeInstrument(row.provider_metadata as Record<string, unknown> | null);
  const paidOn = invoiceDateLabel(row.paid_at, party.timeZone);
  const total = invoiceAmountLabel(row.amount_minor, row.currency);

  const paymentRows: InvoiceView["paymentRows"] = [["Payment date", paidOn]];
  if (instrument) paymentRows.push(["Method", instrument]);
  if (row.provider_payment_id) paymentRows.push(["Transaction ID", row.provider_payment_id]);
  paymentRows.push(["Status", "Paid", true]);

  return {
    title: "Subscription Invoice",
    invoiceNumber,
    invoiceDate: paidOn,
    paidOn,
    total,
    gymName: party.gymName,
    billingContact: party.billingContact,
    addressLines: party.addressLines,
    phone: party.phone,
    email: party.email,
    paymentRows,
    table: {
      headers: ["Description", "Billing cycle", "Service period", "Amount"],
      cells: [
        row.platform_packages?.name ?? "MyFitDesk subscription",
        capitalize(row.platform_packages?.billing_period) ?? "—",
        `${invoiceDateLabel(row.period_start, party.timeZone)} – ${invoiceDateLabel(row.period_end, party.timeZone)}`,
        total,
      ],
      widths: [null, 110, 215, 80],
    },
    totals: "subscription",
    balanceDue: invoiceAmountLabel(0, row.currency),
  };
}
