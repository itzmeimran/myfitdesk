import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { razorpayClient } from "@/features/payment-gateway/providers/razorpay";
import { getPlatformGatewayCredentials } from "@/features/billing/server/platform-gateway";
import { settlePlatformPayment } from "@/features/billing/settle-platform-payment";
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
 * `payment_provider_events` inbox, always answer 200 quickly so Razorpay
 * stops retrying, and never let a browser redirect stand in for this.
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

  // The inbox insert is the entire duplicate defence: a unique violation
  // means this exact event was already handled.
  const { data: inserted, error: insertError } = await supabase
    .from("payment_provider_events")
    .insert({
      provider: "razorpay",
      provider_event_id: `platform:${event.eventId}`,
      event_type: event.eventType,
      payload,
      signature_verified: true,
      organization_id: null,
    })
    .select("id")
    .maybeSingle();

  if (insertError) {
    if (insertError.code === "23505") return NextResponse.json({ ok: true });
    console.error("Failed to record billing webhook event", insertError.message);
    return NextResponse.json({ ok: true });
  }
  if (!inserted) return NextResponse.json({ ok: true });

  try {
    const platformPaymentId = await findPlatformPaymentId(supabase, event.orderId, payload);

    if (platformPaymentId && event.status === "succeeded") {
      await settlePlatformPayment(supabase, {
        platformPaymentId,
        providerPaymentId: event.providerPaymentId,
        providerMetadata: event.metadata,
      });
    } else if (platformPaymentId && event.status === "failed") {
      await supabase
        .from("platform_payments")
        .update({
          status: "failed",
          provider_payment_id: event.providerPaymentId,
          provider_metadata: event.metadata,
        })
        .eq("id", platformPaymentId)
        .eq("status", "created");
    } else {
      const creditPurchaseId = await findWhatsAppCreditPurchaseId(supabase, event.orderId, payload);

      if (creditPurchaseId && event.status === "succeeded") {
        await settleWhatsAppCreditPurchase(supabase, {
          purchaseId: creditPurchaseId,
          providerPaymentId: event.providerPaymentId,
          providerMetadata: event.metadata,
        });
      } else if (creditPurchaseId && event.status === "failed") {
        await supabase
          .from("whatsapp_credit_purchases")
          .update({
            status: "failed",
            provider_payment_id: event.providerPaymentId,
            provider_metadata: event.metadata,
          })
          .eq("id", creditPurchaseId)
          .eq("status", "created");
      }
    }

    await supabase
      .from("payment_provider_events")
      .update({ processed_at: new Date().toISOString() })
      .eq("id", inserted.id);
  } catch (err) {
    await supabase
      .from("payment_provider_events")
      .update({ processing_error: err instanceof Error ? err.message : "Unknown error" })
      .eq("id", inserted.id);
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
    const { data } = await supabase
      .from("platform_payments")
      .select("id")
      .eq("provider_order_id", orderId)
      .maybeSingle();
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
    .maybeSingle();
  // 22P02 = the candidate wasn't a uuid at all; nothing to log.
  if (error && error.code !== "22P02") {
    console.error("Billing webhook lookup by notes failed", error.message);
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
    const { data } = await supabase
      .from("whatsapp_credit_purchases")
      .select("id")
      .eq("provider_order_id", orderId)
      .maybeSingle();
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
    console.error("Billing webhook lookup by notes failed", error.message);
  }
  return data?.id ?? null;
}

export const POST = withApiMonitoring(handlePOST);
