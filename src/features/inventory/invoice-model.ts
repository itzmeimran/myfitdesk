/**
 * The product-sale invoice as a plain value — the one shape the on-screen
 * invoice, the PDF, print and the WhatsApp share are all drawn from, so they
 * cannot disagree about a figure. No server-only imports: client components
 * render it too.
 */

export type SaleInvoiceStatus = "paid" | "partly_refunded" | "refunded";

export type SaleInvoiceLine = {
  /** inventory_sales.id — the line a return is recorded against. */
  saleId: string;
  productName: string;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  gstPercent: number | null;
  gstAmountMinor: number;
};

export type SaleInvoiceView = {
  id: string;
  invoiceNumber: string;
  /** Calendar date of the sale, `YYYY-MM-DD`. */
  saleDate: string;
  currency: string;
  status: SaleInvoiceStatus;
  paymentMethod: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
  customer: { name: string | null; code: string | null; phone: string | null };
  notes: string | null;
  lines: SaleInvoiceLine[];
  subtotalMinor: number;
  discountMinor: number;
  gstMinor: number;
  totalMinor: number;
  /** Money handed back through returns against this invoice's lines. */
  refundedMinor: number;
  seller: {
    name: string;
    /** organizations.tagline (migration 0112); null hides the line. */
    tagline: string | null;
    logoUrl: string | null;
    addressLines: string[];
    contactLine: string | null;
  };
};

/**
 * Every product sale is paid at the till — there is no unpaid sale — so the
 * only way an invoice stops reading "Paid" is money going back out through a
 * return. That is what makes the status dynamic.
 */
export function saleInvoiceStatus(totalMinor: number, refundedMinor: number): SaleInvoiceStatus {
  if (refundedMinor <= 0) return "paid";
  return refundedMinor >= totalMinor ? "refunded" : "partly_refunded";
}

export const SALE_INVOICE_STATUS_LABEL: Record<SaleInvoiceStatus, string> = {
  paid: "Paid",
  partly_refunded: "Partly refunded",
  refunded: "Refunded",
};

const METHOD_LABEL: Record<SaleInvoiceView["paymentMethod"], string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
};

export function salePaymentLabel(method: SaleInvoiceView["paymentMethod"]): string {
  return METHOD_LABEL[method] ?? method;
}

/** Quantity × unit price, before any discount or GST — the "Amount" column. */
export function lineGrossMinor(line: Pick<SaleInvoiceLine, "quantity" | "unitPriceMinor">): number {
  return line.quantity * line.unitPriceMinor;
}

/** "Rohan Mehta" or, for a walk-in, "Walk-in customer". */
export function customerLabel(customer: SaleInvoiceView["customer"]): string {
  return customer.name?.trim() || "Walk-in customer";
}

/** Two letters for the logo square when the gym has uploaded none, skipping a
 * leading article ("The Oxygen Gym" is OG, not TH). */
export function sellerMonogram(name: string): string {
  const words = name.match(/[A-Za-z0-9]+/g) ?? [];
  const significant = words.length > 1 && /^(the|a|an)$/i.test(words[0] ?? "") ? words.slice(1) : words;
  const letters = significant.map((word) => word[0]).join("").toUpperCase();
  return (letters || name.slice(0, 2).toUpperCase() || "FD").slice(0, 2);
}

/** "8 Oct 2026" from a stored calendar date, with no timezone shift. */
export function saleDateLabel(isoDate: string): string {
  const when = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(when.getTime())) return isoDate;
  return when.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The message that goes with a shared invoice: the wording of the approved
 * `inventory_purchase_receipt` template, so a manual share reads exactly like
 * the automatic one. Plain text — no markup that WhatsApp would show literally. */
export function invoiceShareMessage(view: SaleInvoiceView): string {
  return `Hi, your invoice ${view.invoiceNumber} is attached. Thank you for purchasing from ${view.seller.name}. We hope to see you again soon!`;
}

/** Digits only, as wa.me wants them; null when there is no usable number. */
export function whatsAppDigits(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? digits : null;
}
