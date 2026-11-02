const INVOICE_SNAPSHOT_KEY = "myfitdesk_invoice";

export type SubscriptionInvoiceSnapshot = {
  plan_name: string;
  billing_cycle: string;
  subtotal_minor: number;
  discount_minor: number;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Reads the immutable invoice facts captured when checkout started. Older
 * payments legitimately have no snapshot; callers must fall back to the
 * payment row without reconstructing history from today's catalogue price.
 */
export function readSubscriptionInvoiceSnapshot(
  metadata: unknown,
): SubscriptionInvoiceSnapshot | null {
  const raw = asRecord(asRecord(metadata)?.[INVOICE_SNAPSHOT_KEY]);
  if (!raw) return null;

  const planName = typeof raw.plan_name === "string" ? raw.plan_name.trim() : "";
  const billingCycle = typeof raw.billing_cycle === "string" ? raw.billing_cycle.trim() : "";
  const subtotalMinor = raw.subtotal_minor;
  const discountMinor = raw.discount_minor;
  if (
    !planName ||
    !billingCycle ||
    !Number.isSafeInteger(subtotalMinor) ||
    !Number.isSafeInteger(discountMinor) ||
    (subtotalMinor as number) < 0 ||
    (discountMinor as number) < 0 ||
    (discountMinor as number) > (subtotalMinor as number)
  ) {
    return null;
  }

  return {
    plan_name: planName,
    billing_cycle: billingCycle,
    subtotal_minor: subtotalMinor as number,
    discount_minor: discountMinor as number,
  };
}

export function metadataWithInvoiceSnapshot(
  snapshot: SubscriptionInvoiceSnapshot,
): Record<string, unknown> {
  return { [INVOICE_SNAPSHOT_KEY]: snapshot };
}

/** Keeps our checkout-time snapshot while adding Razorpay's settled payment data. */
export function mergePaymentMetadata(
  existing: unknown,
  gateway: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const invoiceSnapshot = asRecord(existing)?.[INVOICE_SNAPSHOT_KEY];
  if (!invoiceSnapshot) return gateway;
  return { ...(gateway ?? {}), [INVOICE_SNAPSHOT_KEY]: invoiceSnapshot };
}
