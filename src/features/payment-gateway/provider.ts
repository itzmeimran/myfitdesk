/** Shared shape every gateway implementation conforms to — mirrors
 * plan.md §12.4's `PaymentProvider` interface. Money rules apply here same
 * as everywhere else in this app: amounts are always integer minor units,
 * and nothing here ever marks a payment succeeded on its own — only the
 * caller acting on a verified webhook event does that (see
 * src/app/api/webhooks/payments/[provider]/route.ts). */

export type GatewayCredentials = {
  keyId: string;
  keySecret: string;
  webhookSecret: string | null;
};

export type CreatePaymentLinkInput = {
  amountMinor: number;
  currency: string;
  description: string;
  customerName: string;
  customerContactE164: string | null;
  customerEmail: string | null;
  /** Our own payments.id — passed through so the gateway's own dashboard
   * and webhook payload can always be traced back to the right row. */
  referenceId: string;
  callbackUrl: string;
};

export type CreatePaymentLinkResult = {
  linkId: string;
  shortUrl: string;
};

/** Standard Checkout is order-based: the server creates the order, the
 * browser only ever collects against an id it was handed. The amount is
 * never taken from the client — it comes from the payments row being
 * settled — so a tampered client can at worst pay the right amount. */
export type CreateCheckoutOrderInput = {
  amountMinor: number;
  currency: string;
  /** Razorpay caps `receipt` at 40 chars; callers pass a short, traceable
   * value (see checkout-actions.ts), not necessarily a raw uuid. */
  receipt: string;
  /** Echoed back on the order in Razorpay's dashboard and webhooks — this
   * is what lets an `order.paid` event find its payment row even when the
   * order id was never persisted. */
  notes: Record<string, string>;
};

export type CreateCheckoutOrderResult = {
  orderId: string;
  amountMinor: number;
  currency: string;
};

export type CheckoutSignatureInput = {
  orderId: string;
  providerPaymentId: string;
  signature: string;
};

/** What the gateway itself says about a payment, fetched server-to-server.
 * A valid checkout signature proves the ids came from the gateway; it does
 * not prove the money was captured, or for how much — only this does. */
export type GatewayPaymentSnapshot = {
  providerPaymentId: string;
  orderId: string | null;
  amountMinor: number;
  currency: string;
  status: string;
  captured: boolean;
  metadata: Record<string, unknown>;
};

export type VerifiedWebhookEvent = {
  eventId: string;
  eventType: string;
  paymentLinkId: string | null;
  providerPaymentId: string | null;
  /** Standard Checkout's join key back to a payments row. */
  orderId: string | null;
  /** Our own payments.id when the gateway echoed it back (payment-link
   * `reference_id`, or an order's `notes.fitdesk_payment_id`) — the
   * fallback route to the right row when no order id was stored. */
  referenceId: string | null;
  /** null = an event this app doesn't act on (still gets recorded in the
   * webhook inbox for the audit trail, just doesn't change a payment). */
  status: "succeeded" | "failed" | null;
  /** What the gateway says actually moved, in minor units — not what we
   * asked it to collect. A signature proves the event is genuinely the
   * gateway's; it says nothing about the amount matching the payment we are
   * about to mark paid. A payment link can be paid partially, or regenerated
   * at a different amount, and without this the row would be settled at its
   * original figure. Null when the payload carries no amount (an event shape
   * this app doesn't act on), in which case the settle step has nothing to
   * check against and refuses rather than guessing. */
  amountMinor: number | null;
  currency: string | null;
  metadata: Record<string, unknown>;
};

export interface PaymentGatewayClient {
  readonly provider: "razorpay" | "phonepe";
  createPaymentLink(credentials: GatewayCredentials, input: CreatePaymentLinkInput): Promise<CreatePaymentLinkResult>;
  createCheckoutOrder(
    credentials: GatewayCredentials,
    input: CreateCheckoutOrderInput,
  ): Promise<CreateCheckoutOrderResult>;
  /** Pure, synchronous HMAC check over the ids the browser handed back.
   * Returns false — never throws — so a mismatch is handled as "reject",
   * not as an unexpected error. */
  verifyCheckoutSignature(credentials: GatewayCredentials, input: CheckoutSignatureInput): boolean;
  fetchPayment(credentials: GatewayCredentials, providerPaymentId: string): Promise<GatewayPaymentSnapshot>;
  verifyCredentials(credentials: GatewayCredentials): Promise<void>;
  /** Returns null for an invalid signature or unparseable body — the
   * caller's job is to treat null exactly like "reject, don't process". */
  verifyAndParseWebhook(credentials: GatewayCredentials, rawBody: string, headers: Headers): VerifiedWebhookEvent | null;
  /** Reads a payload this app already verified and stored back into an
   * event, so a failed delivery can be retried (audit M-12). The raw body
   * and signature header are not kept, so this deliberately performs no
   * verification — it must only ever be handed a row out of
   * `payment_provider_events` whose `signature_verified` is true. */
  parseStoredEvent(payload: Record<string, unknown>): VerifiedWebhookEvent | null;
}
