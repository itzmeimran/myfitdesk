import { NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { getGatewayClient } from "@/features/payment-gateway/clients";
import { resolveGatewayCredentials } from "@/features/payment-gateway/server/credentials";
import { allocateInvoiceNumber } from "@/features/payments/invoice-number";
import { sendPaymentReceiptEmail } from "@/features/payments/receipt-email";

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
    .select("provider, status, key_id, key_secret_encrypted, webhook_secret_encrypted")
    .eq("organization_id", organizationId)
    .eq("provider", provider)
    .maybeSingle();

  if (!integration || integration.status !== "connected") {
    return new NextResponse("Not found", { status: 404 });
  }

  let credentials;
  try {
    credentials = resolveGatewayCredentials(integration);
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
    if (event.status && (event.paymentLinkId || event.providerPaymentId)) {
      let query = supabase
        .from("payments")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("status", "pending_confirmation");
      query = event.paymentLinkId
        ? query.eq("payment_link_id", event.paymentLinkId)
        : query.eq("provider_payment_id", event.providerPaymentId as string);
      const { data: payment } = await query.maybeSingle();

      if (payment) {
        if (event.status === "succeeded") {
          // status-guarded update FIRST, with no invoice number yet — a
          // second event for the same underlying payment (e.g. Razorpay can
          // send both payment_link.paid and payment.captured) or a race
          // with a manual owner confirm must not burn a real invoice
          // number for a transition that doesn't actually happen; only a
          // row this update actually touches gets one allocated below.
          const { data: updated } = await supabase
            .from("payments")
            .update({
              status: "succeeded",
              provider_payment_id: event.providerPaymentId,
              provider_metadata: event.metadata,
              confirmed_at: new Date().toISOString(),
            })
            .eq("id", payment.id)
            .eq("status", "pending_confirmation")
            .select("id, branch_id")
            .maybeSingle();

          if (updated) {
            const { data: org } = await supabase
              .from("organizations")
              .select("name")
              .eq("id", organizationId)
              .maybeSingle();
            const invoiceNumber = org
              ? await allocateInvoiceNumber(supabase, organizationId, updated.branch_id, org.name)
              : null;
            if (invoiceNumber) {
              await supabase.from("payments").update({ invoice_number: invoiceNumber }).eq("id", updated.id);
            }
            await sendPaymentReceiptEmail(supabase, {
              organizationId,
              gymName: org?.name ?? "",
              paymentId: updated.id,
            });
          }
        } else if (event.status === "failed") {
          await supabase
            .from("payments")
            .update({
              status: "cancelled",
              provider_payment_id: event.providerPaymentId,
              provider_metadata: event.metadata,
            })
            .eq("id", payment.id)
            .eq("status", "pending_confirmation");
        }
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
