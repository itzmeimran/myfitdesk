import { NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { isMissingColumnError } from "@/core/db/missing-table";
import { getGatewayClient } from "@/features/payment-gateway/clients";
import { resolveGatewayCredentials } from "@/features/payment-gateway/server/credentials";
import { loadGatewaySecrets } from "@/features/payment-gateway/server/secrets";
import { settleGatewayPayment } from "@/features/payments/settle-gateway-payment";

/**
 * A gateway calls this directly with no signed-in user, so — like the
 * WhatsApp webhook — it lives outside src/features/** specifically to use
 * the service client (see eslint.config.mjs). The URL embeds which org this
 * is for (each gym pastes their own org-specific URL into their own
 * gateway dashboard when connecting — see PaymentGatewaySettingsCard); that
 * id is only ever used to look up that org's own webhook secret, never
 * trusted for anything else — a request whose HMAC signature doesn't match
 * that org's own secret is rejected outright regardless of what the URL or
 * payload claims.
 *
 * Follows plan.md §12.4's fixed webhook rules: read the raw body and verify
 * the signature before parsing anything; dedupe via
 * `payment_provider_events (provider, provider_event_id)` — zero rows
 * inserted means a replay, return 200 and stop; return 200 fast either way
 * (an error makes the provider retry forever); never trust a client-side
 * redirect/callback, only this verified event changes payments.status.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string; organizationId: string }> },
) {
  const { provider, organizationId } = await params;
  if (provider !== "razorpay" && provider !== "phonepe") {
    return new NextResponse("Not found", { status: 404 });
  }

  const rawBody = await request.text();
  const supabase = createServiceClient();

  const { data: integration } = await supabase
    .from("payment_gateway_integrations")
    .select("provider, status, key_id")
    .eq("organization_id", organizationId)
    .eq("provider", provider)
    .maybeSingle();

  if (!integration || integration.status !== "connected") {
    return new NextResponse("Not found", { status: 404 });
  }

  // The encrypted credentials live in an owner-only side table since
  // migration 0046 (audit M-14). This route reaches them through the
  // service client, which bypasses RLS — it has no signed-in user, which
  // is why it lives outside features/** in the first place.
  let credentials;
  try {
    const secrets = await loadGatewaySecrets(supabase, organizationId);
    credentials = resolveGatewayCredentials({ ...integration, ...secrets });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }

  const client = getGatewayClient(provider);
  const event = client.verifyAndParseWebhook(credentials, rawBody, request.headers);
  if (!event) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let parsedPayload: Record<string, unknown>;
  try {
    parsedPayload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }

  const { data: inserted, error: insertError } = await supabase
    .from("payment_provider_events")
    .insert({
      provider,
      provider_event_id: event.eventId,
      event_type: event.eventType,
      payload: parsedPayload,
      signature_verified: true,
      organization_id: organizationId,
    })
    .select("id")
    .maybeSingle();

  if (insertError) {
    if (insertError.code === "23505") {
      // Replay of an event already recorded — nothing to do.
      return NextResponse.json({ ok: true });
    }
    console.error("Failed to record payment webhook event", insertError.message);
    return NextResponse.json({ ok: true });
  }
  if (!inserted) {
    return NextResponse.json({ ok: true });
  }

  try {
    const paymentId = await findPaymentId(supabase, organizationId, event);

    if (paymentId && event.status === "succeeded") {
      const { data: org } = await supabase
        .from("organizations")
        .select("name")
        .eq("id", organizationId)
        .maybeSingle();

      // Shared with the Standard Checkout verify action, so both routes
      // into "this money landed" allocate one invoice number and send one
      // receipt — the guard lives in there, not here.
      //
      // The observed amount is passed through and checked there. A verified
      // signature only proves the event really came from this gym's gateway;
      // it says nothing about how much was actually collected, and a payment
      // link can be paid partially or reissued at a different figure. Without
      // this the row would be marked paid at its *original* amount, invoiced,
      // and receipted to the member for money that never arrived.
      const settled = await settleGatewayPayment(supabase, {
        organizationId,
        gymName: org?.name ?? "",
        paymentId,
        provider,
        providerPaymentId: event.providerPaymentId,
        providerMetadata: event.metadata,
        confirmedBy: null,
        observedAmountMinor: event.amountMinor,
        observedCurrency: event.currency,
      });

      if (settled.outcome === "amount_mismatch") {
        // Deliberately not an error response: the gateway did nothing wrong
        // and retrying would change nothing. The payment stays pending so a
        // human resolves it, and the discrepancy is written onto the event
        // row where the "needs attention" list can surface it.
        throw new Error(
          `Amount mismatch: this payment is for ${settled.expectedMinor} ${settled.expectedCurrency}, ` +
            `but ${provider} reported ${settled.observedMinor ?? "no amount"} ${settled.observedCurrency ?? ""}`.trim() +
            ". Left pending for manual review.",
        );
      }
    } else if (paymentId && event.status === "failed") {
      await supabase
        .from("payments")
        .update({
          status: "cancelled",
          provider,
          provider_payment_id: event.providerPaymentId,
          provider_metadata: event.metadata,
        })
        .eq("organization_id", organizationId)
        .eq("id", paymentId)
        .eq("status", "pending_confirmation");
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

/**
 * Which payments row this event is about, in order of how tightly each
 * candidate is bound to it. A gateway sends several shapes of event for one
 * payment (payment_link.paid, order.paid, payment.captured) and each
 * carries a different subset of ids, so all four routes are needed:
 *
 *   1. the checkout order id — Standard Checkout's own join key;
 *   2. the payment link id — the Payment Links flow's;
 *   3. our own payments.id echoed back in reference_id/notes, which covers
 *      an order whose id was never stored (e.g. migration 0027 not applied);
 *   4. the gateway payment id, for a follow-up event on a payment already
 *      recorded here.
 *
 * Every lookup is scoped to the organization this webhook already
 * authenticated as, so an id lifted from another tenant's payload finds
 * nothing. Status is deliberately not filtered here — telling "already
 * settled" apart from "unknown payment" is the settle step's job.
 */
async function findPaymentId(
  supabase: ReturnType<typeof createServiceClient>,
  organizationId: string,
  event: { orderId: string | null; paymentLinkId: string | null; referenceId: string | null; providerPaymentId: string | null },
): Promise<string | null> {
  const candidates: Array<[column: string, value: string | null]> = [
    ["provider_order_id", event.orderId],
    ["payment_link_id", event.paymentLinkId],
    ["id", event.referenceId],
    ["provider_payment_id", event.providerPaymentId],
  ];

  for (const [column, value] of candidates) {
    if (!value) continue;
    const { data, error } = await supabase
      .from("payments")
      .select("id")
      .eq("organization_id", organizationId)
      .eq(column, value)
      .maybeSingle();
    if (error) {
      // A column this deployment doesn't have yet (0027), or a malformed
      // uuid in `reference_id`. Neither should stop the other lookups.
      if (!isMissingColumnError(error) && error.code !== "22P02") {
        console.error(`Payment webhook lookup by ${column} failed`, error.message);
      }
      continue;
    }
    if (data) return data.id;
  }
  return null;
}
