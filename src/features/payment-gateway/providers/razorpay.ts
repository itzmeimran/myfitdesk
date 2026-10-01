import "server-only";
import crypto from "node:crypto";
import type {
  CheckoutSignatureInput,
  CreateCheckoutOrderInput,
  CreateCheckoutOrderResult,
  CreatePaymentLinkInput,
  CreatePaymentLinkResult,
  GatewayCredentials,
  GatewayPaymentSnapshot,
  PaymentGatewayClient,
  VerifiedWebhookEvent,
} from "@/features/payment-gateway/provider";

/**
 * Razorpay — Basic Auth against https://api.razorpay.com/v1 with the gym's
 * own Key ID/Key Secret (never MyFitDesk's own — there is no
 * MyFitDesk-level Razorpay account; each gym brings its own). Two
 * collection flows share this one client and one webhook:
 *   - Payment Links (/payment_links) — the gym sends a link, the member
 *     pays out of band, whenever.
 *   - Standard Checkout (/orders + checkout.js) — an order is created
 *     server-side and the member pays there and then in the modal.
 * Neither ever marks a payment succeeded on its own: the browser's
 * checkout response is only believed after its signature verifies AND the
 * payment is re-read from this API (see fetchPayment), and the webhook is
 * the backstop for when that browser never comes back.
 *
 * Called with plain fetch rather than the `razorpay` npm SDK — the Orders,
 * Payments and Payment Links endpoints this app touches are three REST
 * calls with Basic Auth, and the signature checks are one node:crypto HMAC
 * each. Adding the SDK would duplicate code that already works here.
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

/** `kind` exists so a caller can tell a rejected credential apart from a
 * bad request apart from Razorpay being down, without string-matching a
 * message. Actions map it to what the operator should actually do. */
export type RazorpayErrorKind = "unauthorized" | "invalid_request" | "gateway";

export class RazorpayError extends Error {
  readonly kind: RazorpayErrorKind;
  readonly httpStatus: number | null;

  constructor(message: string, kind: RazorpayErrorKind = "gateway", httpStatus: number | null = null) {
    super(message);
    this.name = "RazorpayError";
    this.kind = kind;
    this.httpStatus = httpStatus;
  }
}

const API_BASE = "https://api.razorpay.com/v1";

/** Razorpay's own floor for a live order: ₹1.00. Checked here as well as in
 * the action so no caller can slip under it. */
export const MIN_AMOUNT_MINOR = 100;

function classify(status: number): RazorpayErrorKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 400) return "invalid_request";
  return "gateway";
}

/** One place that turns a Razorpay HTTP response into either parsed JSON or
 * a classified RazorpayError — so every endpoint reports failures the same
 * way instead of each inventing its own message. */
async function razorpayFetch<T>(
  credentials: GatewayCredentials,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: init?.method ?? "GET",
      headers: authHeader(credentials),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    // Network-level failure (DNS, TLS, timeout) — never a credential problem.
    throw new RazorpayError("Couldn't reach Razorpay. Check the connection and try again.", "gateway", null);
  }

  const json = (await response.json().catch(() => ({}))) as T & { error?: { description?: string } };

  if (!response.ok) {
    const kind = classify(response.status);
    const message =
      kind === "unauthorized"
        ? "Razorpay rejected these API keys. Reconnect the gateway in Settings with a valid Key ID and Key Secret."
        : (json.error?.description ?? `Razorpay request failed (HTTP ${response.status}).`);
    throw new RazorpayError(message, kind, response.status);
  }

  return json;
}

function authHeader(credentials: GatewayCredentials): Record<string, string> {
  const basic = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString("base64");
  return { Authorization: `Basic ${basic}`, "Content-Type": "application/json" };
}

async function createPaymentLink(
  credentials: GatewayCredentials,
  input: CreatePaymentLinkInput,
): Promise<CreatePaymentLinkResult> {
  const json = await razorpayFetch<{ id?: string; short_url?: string }>(credentials, "/payment_links", {
    method: "POST",
    body: {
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
    },
  });

  if (!json.id || !json.short_url) {
    throw new RazorpayError("Razorpay didn't return a payment link.");
  }
  return { linkId: json.id, shortUrl: json.short_url };
}

/** Step 1 of Standard Checkout: create the order the modal will collect
 * against. The amount comes from the caller (which reads it off the
 * payments row), never from the browser. */
async function createCheckoutOrder(
  credentials: GatewayCredentials,
  input: CreateCheckoutOrderInput,
): Promise<CreateCheckoutOrderResult> {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor < MIN_AMOUNT_MINOR) {
    throw new RazorpayError(
      `Razorpay needs at least ${MIN_AMOUNT_MINOR / 100} ${input.currency} to take a payment.`,
      "invalid_request",
    );
  }

  const json = await razorpayFetch<{ id?: string; amount?: number; currency?: string }>(credentials, "/orders", {
    method: "POST",
    body: {
      amount: input.amountMinor,
      currency: input.currency,
      // Razorpay rejects a receipt longer than 40 characters.
      receipt: input.receipt.slice(0, 40),
      notes: input.notes,
    },
  });

  if (!json.id) {
    throw new RazorpayError("Razorpay didn't return an order.");
  }
  return {
    orderId: json.id,
    // Trust Razorpay's echo of what it actually booked over what we asked
    // for — the settle step compares this against the payments row.
    amountMinor: typeof json.amount === "number" ? json.amount : input.amountMinor,
    currency: json.currency ?? input.currency,
  };
}

/** Step 3 of Standard Checkout. Razorpay signs `order_id|payment_id` with
 * the key secret, so a browser can't forge a success it didn't get — but
 * see fetchPayment: this proves the ids are genuine, not that money moved. */
function verifyCheckoutSignature(credentials: GatewayCredentials, input: CheckoutSignatureInput): boolean {
  if (!input.orderId || !input.providerPaymentId || !input.signature) return false;
  const expected = crypto
    .createHmac("sha256", credentials.keySecret)
    .update(`${input.orderId}|${input.providerPaymentId}`)
    .digest("hex");
  return timingSafeEqualHex(input.signature, expected);
}

/** Reads the payment back from Razorpay server-to-server. This is what
 * turns "the browser says it paid" into "Razorpay says it captured this
 * amount, in this currency, against this order". */
async function fetchPayment(
  credentials: GatewayCredentials,
  providerPaymentId: string,
): Promise<GatewayPaymentSnapshot> {
  const entity = await razorpayFetch<Record<string, unknown>>(
    credentials,
    `/payments/${encodeURIComponent(providerPaymentId)}`,
  );

  const id = entity.id as string | undefined;
  if (!id) {
    throw new RazorpayError("Razorpay didn't return that payment.");
  }
  return {
    providerPaymentId: id,
    orderId: (entity.order_id as string | null) ?? null,
    amountMinor: typeof entity.amount === "number" ? entity.amount : 0,
    currency: (entity.currency as string | undefined) ?? "",
    status: (entity.status as string | undefined) ?? "unknown",
    captured: entity.captured === true,
    metadata: entity,
  };
}

/** A cheap, side-effect-free call to confirm a Key ID/Key Secret pair
 * actually authenticates, before storing them — same reasoning as the
 * WhatsApp connect flow confirming the token against Meta before saving. */
async function verifyCredentials(credentials: GatewayCredentials): Promise<void> {
  try {
    await razorpayFetch(credentials, "/payment_links?count=1");
  } catch (err) {
    if (err instanceof RazorpayError && err.kind === "unauthorized") {
      throw new RazorpayError(
        "Couldn't verify these Razorpay keys — check the Key ID and Key Secret and try again.",
        "unauthorized",
        err.httpStatus,
      );
    }
    throw err;
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// order.paid is Standard Checkout's success event; the other two belong to
// the Payment Links flow. All three can legitimately arrive for one
// payment, which is why the settle step is status-guarded and idempotent.
const SUCCESS_EVENTS = new Set(["payment_link.paid", "payment.captured", "order.paid"]);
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

  return parseEvent(payload);
}

/**
 * Reads an already-verified payload back into an event. Split out of
 * verifyAndParseWebhook so an owner can retry a delivery that failed
 * processing (audit M-12): the raw body and its signature header are not
 * stored, only the parsed JSON, so a retry cannot re-run the HMAC — and
 * does not need to. The signature was checked when the event arrived and
 * `payment_provider_events.signature_verified` records that it passed;
 * re-parsing a row this app itself wrote is not new untrusted input.
 *
 * Signature verification lives in the caller above, never here, so this can
 * never become a way to process an unverified payload.
 */
function parseStoredEvent(payload: Record<string, unknown>): VerifiedWebhookEvent | null {
  return parseEvent(payload);
}

function parseEvent(payload: Record<string, unknown>): VerifiedWebhookEvent | null {
  const eventType = payload.event as string | undefined;
  if (!eventType) return null;

  const nested = payload.payload as
    | {
        payment?: { entity?: Record<string, unknown> };
        payment_link?: { entity?: Record<string, unknown> };
        order?: { entity?: Record<string, unknown> };
      }
    | undefined;
  const paymentEntity = nested?.payment?.entity;
  const linkEntity = nested?.payment_link?.entity;
  const orderEntity = nested?.order?.entity;

  const orderId = (paymentEntity?.order_id as string | undefined) ?? (orderEntity?.id as string | undefined) ?? null;

  // Our own payments.id, whichever way this gateway echoed it back. Only
  // ever used to look up a row inside the org this webhook already
  // authenticated as — the HMAC above is what makes it trustworthy.
  const notesOf = (entity: Record<string, unknown> | undefined): string | null => {
    const notes = entity?.notes as Record<string, unknown> | undefined;
    const value = notes?.fitdesk_payment_id;
    return typeof value === "string" && value.length > 0 ? value : null;
  };
  const referenceId =
    (linkEntity?.reference_id as string | undefined) ?? notesOf(orderEntity) ?? notesOf(paymentEntity) ?? null;

  // Razorpay's webhook payload doesn't document a single guaranteed unique
  // event id in every event shape, so build a stable one from data that's
  // identical across retried deliveries of the same event (a real retry
  // resends the exact same payload).
  const eventId = `${eventType}:${
    (paymentEntity?.id as string) ?? (linkEntity?.id as string) ?? (orderEntity?.id as string) ?? "unknown"
  }:${(payload.created_at as number | string | undefined) ?? "unknown"}`;

  let status: "succeeded" | "failed" | null = null;
  if (SUCCESS_EVENTS.has(eventType)) status = "succeeded";
  else if (FAILURE_EVENTS.has(eventType)) status = "failed";

  // What actually moved, in order of how directly each entity reports it.
  // The payment entity's `amount` is the sum Razorpay genuinely captured, so
  // it wins whenever present. An `order.paid` carries no payment entity, and
  // there `amount_paid` — not `amount`, which is what the order was *raised*
  // for — is the figure that reflects reality. A payment link's own `amount`
  // is the last resort and the weakest: it is what we asked for, which is
  // exactly the number this check exists to stop us trusting, so it is only
  // used when nothing better is in the payload.
  const numeric = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const amountMinor =
    numeric(paymentEntity?.amount) ?? numeric(orderEntity?.amount_paid) ?? numeric(linkEntity?.amount);
  const currency =
    (paymentEntity?.currency as string | undefined) ??
    (orderEntity?.currency as string | undefined) ??
    (linkEntity?.currency as string | undefined) ??
    null;

  return {
    eventId,
    eventType,
    paymentLinkId: (linkEntity?.id as string) ?? null,
    providerPaymentId: (paymentEntity?.id as string) ?? null,
    orderId,
    referenceId,
    status,
    amountMinor,
    currency,
    metadata: paymentEntity ?? {},
  };
}

export type RazorpaySubscription = {
  id: string; plan_id: string; status: string; notes: Record<string, string>;
  start_at: number; charge_at: number | null; current_start: number | null; current_end: number | null;
  paid_count: number; payment_method?: string; ended_at?: number | null;
};
export type RazorpayPlan = { id: string; period: string; interval: number; item: { amount: number; currency: string }; notes?: Record<string, string> };
export type RazorpayInvoice = {
  id: string; subscription_id: string; payment_id: string | null; order_id: string | null;
  status: string; amount_paid: number; currency: string; billing_start: number | null;
  billing_end: number | null; paid_at: number | null; amount_due: number;
};
async function fetchSubscription(credentials: GatewayCredentials, id: string): Promise<RazorpaySubscription> {
  return razorpayFetch(credentials, `/subscriptions/${encodeURIComponent(id)}`);
}
async function createSubscription(credentials: GatewayCredentials, input: {
  plan_id: string; total_count: number; start_at: number; notes: Record<string, string>;
}): Promise<RazorpaySubscription> {
  return razorpayFetch(credentials, "/subscriptions", { method: "POST", body: { ...input, quantity: 1, customer_notify: true } });
}
async function cancelSubscription(credentials: GatewayCredentials, id: string, atEnd: boolean): Promise<RazorpaySubscription> {
  return razorpayFetch(credentials, `/subscriptions/${encodeURIComponent(id)}/cancel`, { method: "POST", body: { cancel_at_cycle_end: atEnd } });
}
async function fetchPlan(credentials: GatewayCredentials, id: string): Promise<RazorpayPlan> {
  return razorpayFetch(credentials, `/plans/${encodeURIComponent(id)}`);
}
async function createPlan(credentials: GatewayCredentials, input: {
  period: string; interval: number; item: { name: string; amount: number; currency: string }; notes: Record<string, string>;
}): Promise<RazorpayPlan> {
  return razorpayFetch(credentials, "/plans", { method: "POST", body: input });
}
async function findPlanByVersion(credentials: GatewayCredentials, version: string): Promise<RazorpayPlan | null> {
  for (let skip = 0; skip < 1000; skip += 100) {
    const page = await razorpayFetch<{ items: RazorpayPlan[] }>(credentials, `/plans?count=100&skip=${skip}`);
    const found = page.items.filter((plan) => plan.notes?.fitdesk_price_version === version);
    if (found.length > 1) throw new RazorpayError("Multiple price-version plans require support reconciliation.");
    if (found[0]) return found[0];
    if (page.items.length < 100) return null;
  }
  throw new RazorpayError("Plan lookup requires support reconciliation.");
}
async function fetchInvoice(credentials: GatewayCredentials, id: string): Promise<RazorpayInvoice> {
  return razorpayFetch(credentials, `/invoices/${encodeURIComponent(id)}`);
}
async function listSubscriptionInvoices(credentials: GatewayCredentials, id: string, skip = 0) {
  return razorpayFetch<{ items: RazorpayInvoice[] }>(credentials, `/invoices?subscription_id=${encodeURIComponent(id)}&count=100&skip=${skip}`);
}
async function findSubscriptionByOperation(credentials: GatewayCredentials, operationId: string, createdAt: string) {
  const from = Math.floor(new Date(createdAt).getTime() / 1000) - 60;
  for (let skip = 0; skip < 1000; skip += 100) {
    const page = await razorpayFetch<{ items: RazorpaySubscription[] }>(credentials, `/subscriptions?count=100&skip=${skip}&from=${from}`);
    const found = page.items.filter((s) => s.notes?.fitdesk_billing_operation_id === operationId);
    if (found.length > 1) throw new RazorpayError("Multiple subscriptions require support reconciliation.");
    if (found[0]) return found[0];
    if (page.items.length < 100) return null;
  }
  throw new RazorpayError("Subscription lookup requires support reconciliation.");
}
function verifySubscriptionSignature(credentials: GatewayCredentials, paymentId: string, subscriptionId: string, signature: string) {
  const expected = crypto.createHmac("sha256", credentials.keySecret).update(`${paymentId}|${subscriptionId}`).digest("hex");
  return timingSafeEqualHex(signature, expected);
}

export const razorpayClient: PaymentGatewayClient & {
  fetchSubscription: typeof fetchSubscription; createSubscription: typeof createSubscription;
  cancelSubscription: typeof cancelSubscription; fetchPlan: typeof fetchPlan; fetchInvoice: typeof fetchInvoice;
  createPlan: typeof createPlan; findPlanByVersion: typeof findPlanByVersion;
  listSubscriptionInvoices: typeof listSubscriptionInvoices; findSubscriptionByOperation: typeof findSubscriptionByOperation;
  verifySubscriptionSignature: typeof verifySubscriptionSignature;
} = {
  provider: "razorpay",
  createPaymentLink,
  createCheckoutOrder,
  verifyCheckoutSignature,
  fetchPayment,
  verifyCredentials,
  verifyAndParseWebhook,
  parseStoredEvent,
  fetchSubscription, createSubscription, cancelSubscription, fetchPlan, fetchInvoice,
  createPlan, findPlanByVersion,
  listSubscriptionInvoices, findSubscriptionByOperation, verifySubscriptionSignature,
};
