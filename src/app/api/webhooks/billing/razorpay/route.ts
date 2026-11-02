import { withApiMonitoring } from "@/core/perf/api-monitor";
import { createHash } from "node:crypto";
import { processRecurringWebhook } from "@/features/billing/recurring";
import { getRecurringSettlementGateway } from "@/features/billing/server/platform-gateway";
import { safeBillingWebhookPayload } from "@/features/billing/webhook-payload";
import { NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { razorpayClient } from "@/features/payment-gateway/providers/razorpay";
import { getPlatformGatewayCredentials } from "@/features/billing/server/platform-gateway";
import { settlePlatformPayment } from "@/features/billing/settle-platform-payment";
import { mergePaymentMetadata } from "@/features/billing/invoice-snapshot";
import { settleWhatsAppCreditPurchase } from "@/features/whatsapp/credits";

/**
 * Razorpay webhook for MyFitDesk's OWN account — SaaS package payments AND
 * WhatsApp credit purchases (migration 0065). Both are "gym owner pays
 * MyFitDesk" money through the same account, so they share this one
 * endpoint and one webhook secret rather than each getting their own — an
 * event is dispatched to whichever of `platform_payments` /
 * `whatsapp_credit_purchases` its order id actually belongs to.
 *
 * Deliberately a different route from
 * /api/webhooks/payments/[provider]/[organizationId], which handles a
 * *gym's* own account collecting from its members. That one finds the
 * webhook secret per organization; this one uses the single platform secret
 * from env, and its events are never tenant-scoped by URL — the payment row
 * itself says which gym paid.
 *
 * Same fixed rules as the other webhook (plan.md §12.4): verify the
 * signature over the raw body before parsing anything, dedupe through the
 * `payment_provider_events` inbox, acknowledge completed work and return 503
 * for retryable failures. Never let a browser redirect stand in for this.
 *
 * This is the backstop that matters most for billing: if an owner's browser
 * dies after paying, this is what still gives them the package (or the
 * credits) they bought.
 */
async function handlePOST(request: Request) {
  const credentials = getPlatformGatewayCredentials();
  if (!credentials?.webhookSecret) {
    // Not configured — refuse rather than accept events we cannot verify.
    return new NextResponse("Not found", { status: 404 });
  }

  const rawBody = await request.text();
  const event = razorpayClient.verifyAndParseWebhook(credentials, rawBody, request.headers);
  if (!event) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }

  const supabase = createServiceClient();

  const eventId = request.headers.get("x-razorpay-event-id") ?? createHash("sha256").update(rawBody).digest("hex");
  const { data: claim, error: claimError } = await supabase.rpc("claim_platform_billing_event", {
    p_event_id: `platform:${eventId}`, p_type: event.eventType, p_payload: safeBillingWebhookPayload(payload),
  });
  if (claimError || !claim) return NextResponse.json({ error: "Webhook inbox unavailable" }, { status: 503 });
  if (claim.state === "done") return NextResponse.json({ ok: true });
  if (claim.state !== "claimed" || !claim.id || !claim.token) return NextResponse.json({ error: "Webhook processing in progress" }, { status: 503 });

  try {
    const knownPlatformPayment = await findPlatformPaymentId(supabase, event.orderId, payload);
    const knownCreditPurchase = knownPlatformPayment ? null : await findWhatsAppCreditPurchaseId(supabase, event.orderId, payload);
    const nested = payload.payload as { payment?: { entity?: { invoice_id?: string } } } | undefined;
    let recurringHandled = false;
    if (!knownPlatformPayment && !knownCreditPurchase && (event.eventType.startsWith("subscription.") || nested?.payment?.entity?.invoice_id)) {
      const { credentials: recurringCredentials, environment } = getRecurringSettlementGateway();
      recurringHandled = await processRecurringWebhook(supabase, recurringCredentials, environment, payload);
    }
    const platformPaymentId = recurringHandled ? null : knownPlatformPayment;

    if (platformPaymentId && event.status === "succeeded") {
      const { data: expected, error: expectedError } = await supabase.from("platform_payments")
        .select("amount_minor, currency, provider_order_id, provider_metadata").eq("id", platformPaymentId).single();
      if (expectedError) throw new Error(expectedError.message);
      if (event.amountMinor !== expected.amount_minor || event.currency !== expected.currency || event.orderId !== expected.provider_order_id) {
        throw new Error("Platform payment amount/currency/order mismatch.");
      }
      await settlePlatformPayment(supabase, {
        platformPaymentId,
        providerPaymentId: event.providerPaymentId,
        providerMetadata: mergePaymentMetadata(expected.provider_metadata, event.metadata),
      });
    } else if (platformPaymentId && event.status === "failed") {
      const { error: failureError } = await supabase
        .from("platform_payments")
        .update({
          status: "failed",
          provider_payment_id: event.providerPaymentId,
          provider_metadata: event.metadata,
        })
        .eq("id", platformPaymentId)
        .eq("status", "created");
      if (failureError) throw new Error(failureError.message);
    } else if (!recurringHandled) {
      const creditPurchaseId = knownCreditPurchase;

      if (creditPurchaseId && event.status === "succeeded") {
        await settleWhatsAppCreditPurchase(supabase, {
          purchaseId: creditPurchaseId,
          providerPaymentId: event.providerPaymentId,
          providerMetadata: event.metadata,
        });
      } else if (creditPurchaseId && event.status === "failed") {
        const { error: failureError } = await supabase
          .from("whatsapp_credit_purchases")
          .update({
            status: "failed",
            provider_payment_id: event.providerPaymentId,
            provider_metadata: event.metadata,
          })
          .eq("id", creditPurchaseId)
          .eq("status", "created");
        if (failureError) throw new Error(failureError.message);
      }
    }

    const { data: completed, error: completeError } = await supabase.from("payment_provider_events")
      .update({ processed_at: new Date().toISOString(), processing_started_at: null, processing_error: null })
      .eq("id", claim.id).eq("processing_started_at", claim.token).select("id").maybeSingle();
    if (completeError) throw new Error(completeError.message);
    if (!completed) return NextResponse.json({ error: "Webhook claim changed; retry delivery" }, { status: 503 });
  } catch (err) {
    await supabase
      .from("payment_provider_events")
      .update({ processing_error: err instanceof Error ? err.message.slice(0, 500) : "Unknown error", processing_started_at: null })
      .eq("id", claim.id).eq("processing_started_at", claim.token);
    return NextResponse.json({ error: "Webhook processing failed; retry delivery" }, { status: 503 });
  }

  return NextResponse.json({ ok: true });
}

/** Order id first — it is stored before the modal ever opens. The notes
 * fallback covers an event shape that carries the order entity but no id we
 * recognise, and costs one extra lookup only when the first misses. */
async function findPlatformPaymentId(
  supabase: ReturnType<typeof createServiceClient>,
  orderId: string | null,
  payload: Record<string, unknown>,
): Promise<string | null> {
  if (orderId) {
    const { data, error } = await supabase
      .from("platform_payments")
      .select("id")
      .eq("provider_order_id", orderId)
      .is("provider_subscription_id", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data.id;
  }

  const nested = payload.payload as
    | { order?: { entity?: { notes?: Record<string, unknown>; receipt?: string } } }
    | undefined;
  const notes = nested?.order?.entity?.notes;
  const fromNotes = notes?.fitdesk_platform_payment_id;
  const candidate =
    typeof fromNotes === "string" ? fromNotes : (nested?.order?.entity?.receipt ?? null);
  if (!candidate) return null;

  const { data, error } = await supabase
    .from("platform_payments")
    .select("id")
    .eq("id", candidate)
    .is("provider_subscription_id", null)
    .maybeSingle();
  // 22P02 = the candidate wasn't a uuid at all; nothing to log.
  if (error && error.code !== "22P02") {
    throw new Error(error.message);
  }
  return data?.id ?? null;
}

/** Same shape as findPlatformPaymentId, for the other table this one
 * account's webhook now covers — order id first, the notes fallback (this
 * time under `fitdesk_whatsapp_credit_purchase_id`) only when that misses. */
async function findWhatsAppCreditPurchaseId(
  supabase: ReturnType<typeof createServiceClient>,
  orderId: string | null,
  payload: Record<string, unknown>,
): Promise<string | null> {
  if (orderId) {
    const { data, error } = await supabase
      .from("whatsapp_credit_purchases")
      .select("id")
      .eq("provider_order_id", orderId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return data.id;
  }

  const nested = payload.payload as
    | { order?: { entity?: { notes?: Record<string, unknown>; receipt?: string } } }
    | undefined;
  const notes = nested?.order?.entity?.notes;
  const fromNotes = notes?.fitdesk_whatsapp_credit_purchase_id;
  const candidate =
    typeof fromNotes === "string" ? fromNotes : (nested?.order?.entity?.receipt ?? null);
  if (!candidate) return null;

  const { data, error } = await supabase
    .from("whatsapp_credit_purchases")
    .select("id")
    .eq("id", candidate)
    .maybeSingle();
  if (error && error.code !== "22P02") {
    throw new Error(error.message);
  }
  return data?.id ?? null;
}

export const POST = withApiMonitoring(handlePOST);
