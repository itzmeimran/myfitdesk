import {
  invoiceAmountLabel,
  invoiceDateLabel,
  type InvoiceParty,
  type InvoiceView,
} from "@/features/billing/invoice-pdf";
import { readSubscriptionInvoiceSnapshot } from "@/features/billing/invoice-snapshot";

/** The columns of `platform_payments` a subscription invoice is drawn from. */
export const SUBSCRIPTION_INVOICE_COLUMNS =
  "id, amount_minor, currency, status, provider, invoice_number, paid_at, period_start, period_end, provider_payment_id, provider_metadata, initiated_by, platform_packages(name, billing_period)";

export type SubscriptionInvoiceRow = {
  amount_minor: number;
  currency: string;
  provider: string;
  paid_at: string | null;
  period_start: string | null;
  period_end: string | null;
  provider_payment_id: string | null;
  provider_metadata: unknown;
  platform_packages: { name: string; billing_period: string } | null;
};

function billingCycleLabel(value: string | null | undefined): string {
  if (value === "monthly") return "Monthly";
  if (value === "yearly" || value === "annual") return "Annual";
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : "—";
}

function paymentMethodLabel(provider: string, metadata: unknown): string {
  const values = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : null;
  const method = typeof values?.method === "string" ? values.method.toLowerCase() : "";
  const methodLabels: Record<string, string> = {
    cash: "Cash",
    upi: "UPI",
    card: "Card",
    netbanking: "Net banking",
    bank_transfer: "Bank transfer",
    wallet: "Wallet",
    cheque: "Cheque",
  };
  const cleanMethod = methodLabels[method] ?? (method ? method.charAt(0).toUpperCase() + method.slice(1) : "");
  const cleanProvider = provider.toLowerCase() === "razorpay" ? "Razorpay" : provider;
  return cleanMethod ? (cleanMethod === cleanProvider ? cleanMethod : `${cleanMethod} via ${cleanProvider}`) : cleanProvider;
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
  const snapshot = readSubscriptionInvoiceSnapshot(row.provider_metadata);
  const paidOn = invoiceDateLabel(row.paid_at, party.timeZone);
  const amountPaid = invoiceAmountLabel(row.amount_minor, row.currency);
  // The snapshot is trusted while the money received does not exceed the
  // discounted price. Receiving less is a settlement the owner accepted;
  // receiving more would mean the snapshot describes some other price.
  const snapshotIsConsistent = Boolean(
    snapshot && snapshot.subtotal_minor - snapshot.discount_minor >= row.amount_minor,
  );
  const subtotalMinor = snapshotIsConsistent ? snapshot!.subtotal_minor : row.amount_minor;
  const discountMinor = snapshotIsConsistent ? snapshot!.discount_minor : 0;
  const afterDiscountMinor = subtotalMinor - discountMinor;
  const waiverMinor = Math.max(0, afterDiscountMinor - row.amount_minor);

  const paymentRows: InvoiceView["paymentRows"] = [["Payment date", paidOn]];
  paymentRows.push(["Method", paymentMethodLabel(row.provider, row.provider_metadata)]);
  if (row.provider_payment_id) paymentRows.push(["Transaction ID", row.provider_payment_id]);
  paymentRows.push(["Status", "Paid", true]);

  return {
    title: "Subscription Invoice",
    invoiceNumber,
    invoiceDate: paidOn,
    paidOn,
    total: amountPaid,
    subtotal: invoiceAmountLabel(subtotalMinor, row.currency),
    discount: discountMinor > 0 ? invoiceAmountLabel(discountMinor, row.currency) : null,
    afterDiscount: invoiceAmountLabel(afterDiscountMinor, row.currency),
    waiver: waiverMinor > 0 ? invoiceAmountLabel(waiverMinor, row.currency) : null,
    gymName: party.gymName,
    billingContact: party.billingContact,
    addressLines: party.addressLines,
    phone: party.phone,
    email: party.email,
    paymentRows,
    table: {
      headers: ["Description", "Billing cycle", "Service period", "Amount"],
      cells: [
        snapshot?.plan_name ?? row.platform_packages?.name ?? "MyFitDesk subscription",
        billingCycleLabel(snapshot?.billing_cycle ?? row.platform_packages?.billing_period),
        `${invoiceDateLabel(row.period_start, party.timeZone)} – ${invoiceDateLabel(row.period_end, party.timeZone)}`,
        invoiceAmountLabel(subtotalMinor, row.currency),
      ],
      widths: [null, 110, 215, 80],
    },
    totals: "subscription",
    balanceDue: invoiceAmountLabel(0, row.currency),
  };
}
