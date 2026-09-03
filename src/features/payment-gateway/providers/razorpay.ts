import "server-only";
import crypto from "node:crypto";
import type {
  CreatePaymentLinkInput,
  CreatePaymentLinkResult,
  GatewayCredentials,
  PaymentGatewayClient,
  VerifiedWebhookEvent,
} from "@/features/payment-gateway/provider";

/**
 * Razorpay Payment Links — https://api.razorpay.com/v1/payment_links,
 * Basic Auth with the gym's own Key ID/Key Secret (never MyFitDesk's own —
 * there is no MyFitDesk-level Razorpay account; each gym brings its own).
 *
 * IMPORTANT: this is built from Razorpay's public documentation, not
 * exercised against a live Razorpay account — this environment has no
 * network egress to razorpay.com (same shape as this project's other
 * unverified third-party integrations — see CLAUDE.md). Field names below
 * (amount in paise, `customer`/`notify`/`reference_id`/`callback_url`
 * request fields, `id`/`short_url` response fields, the
 * `X-Razorpay-Signature` HMAC-SHA256-over-raw-body webhook scheme) match
 * Razorpay's documented API shape as of this pass, but confirm them
 * against a real account before relying on this in production — an API
 * contract can drift from what's written here.
 */

export class RazorpayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RazorpayError";
  }
}

const API_BASE = "https://api.razorpay.com/v1";

function authHeader(credentials: GatewayCredentials): Record<string, string> {
  const basic = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString("base64");
  return { Authorization: `Basic ${basic}`, "Content-Type": "application/json" };
}

async function createPaymentLink(
  credentials: GatewayCredentials,
  input: CreatePaymentLinkInput,
): Promise<CreatePaymentLinkResult> {
  const response = await fetch(`${API_BASE}/payment_links`, {
    method: "POST",
    headers: authHeader(credentials),
    body: JSON.stringify({
      amount: input.amountMinor,
      currency: input.currency,
      description: input.description,
      customer: {
        name: input.customerName,
        contact: input.customerContactE164 ?? undefined,
        email: input.customerEmail ?? undefined,
      },
      notify: { sms: Boolean(input.customerContactE164), email: Boolean(input.customerEmail) },
      reference_id: input.referenceId,
      callback_url: input.callbackUrl,
      callback_method: "get",
    }),
  });

  const json = (await response.json().catch(() => ({}))) as {
    id?: string;
    short_url?: string;
    error?: { description?: string };
  };

  if (!response.ok) {
    throw new RazorpayError(json.error?.description ?? `Razorpay request failed (HTTP ${response.status}).`);
  }
  if (!json.id || !json.short_url) {
    throw new RazorpayError("Razorpay didn't return a payment link.");
  }
  return { linkId: json.id, shortUrl: json.short_url };
}

/** A cheap, side-effect-free call to confirm a Key ID/Key Secret pair
 * actually authenticates, before storing them — same reasoning as the
 * WhatsApp connect flow confirming the token against Meta before saving. */
async function verifyCredentials(credentials: GatewayCredentials): Promise<void> {
  const response = await fetch(`${API_BASE}/payment_links?count=1`, { headers: authHeader(credentials) });
  if (!response.ok) {
    throw new RazorpayError("Couldn't verify these Razorpay keys — check the Key ID and Key Secret and try again.");
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const SUCCESS_EVENTS = new Set(["payment_link.paid", "payment.captured"]);
const FAILURE_EVENTS = new Set(["payment.failed", "payment_link.expired", "payment_link.cancelled"]);

function verifyAndParseWebhook(
  credentials: GatewayCredentials,
  rawBody: string,
  headers: Headers,
): VerifiedWebhookEvent | null {
  if (!credentials.webhookSecret) return null;

  const signature = headers.get("x-razorpay-signature");
  if (!signature) return null;

  const expected = crypto.createHmac("sha256", credentials.webhookSecret).update(rawBody).digest("hex");
  if (!/^[0-9a-f]+$/i.test(signature) || !timingSafeEqualHex(signature, expected)) return null;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return null;
  }

  const eventType = payload.event as string | undefined;
  if (!eventType) return null;

  const nested = payload.payload as
    | { payment?: { entity?: Record<string, unknown> }; payment_link?: { entity?: Record<string, unknown> } }
    | undefined;
  const paymentEntity = nested?.payment?.entity;
  const linkEntity = nested?.payment_link?.entity;

  // Razorpay's webhook payload doesn't document a single guaranteed unique
  // event id in every event shape, so build a stable one from data that's
  // identical across retried deliveries of the same event (a real retry
  // resends the exact same payload).
  const eventId = `${eventType}:${(paymentEntity?.id as string) ?? (linkEntity?.id as string) ?? "unknown"}:${
    (payload.created_at as number | string | undefined) ?? "unknown"
  }`;

  let status: "succeeded" | "failed" | null = null;
  if (SUCCESS_EVENTS.has(eventType)) status = "succeeded";
  else if (FAILURE_EVENTS.has(eventType)) status = "failed";

  return {
    eventId,
    eventType,
    paymentLinkId: (linkEntity?.id as string) ?? null,
    providerPaymentId: (paymentEntity?.id as string) ?? null,
    status,
    metadata: paymentEntity ?? {},
  };
}

export const razorpayClient: PaymentGatewayClient = {
  provider: "razorpay",
  createPaymentLink,
  verifyCredentials,
  verifyAndParseWebhook,
};
