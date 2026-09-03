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

export type VerifiedWebhookEvent = {
  eventId: string;
  eventType: string;
  paymentLinkId: string | null;
  providerPaymentId: string | null;
  /** null = an event this app doesn't act on (still gets recorded in the
   * webhook inbox for the audit trail, just doesn't change a payment). */
  status: "succeeded" | "failed" | null;
  metadata: Record<string, unknown>;
};

export interface PaymentGatewayClient {
  readonly provider: "razorpay" | "phonepe";
  createPaymentLink(credentials: GatewayCredentials, input: CreatePaymentLinkInput): Promise<CreatePaymentLinkResult>;
  verifyCredentials(credentials: GatewayCredentials): Promise<void>;
  /** Returns null for an invalid signature or unparseable body — the
   * caller's job is to treat null exactly like "reject, don't process". */
  verifyAndParseWebhook(credentials: GatewayCredentials, rawBody: string, headers: Headers): VerifiedWebhookEvent | null;
}
