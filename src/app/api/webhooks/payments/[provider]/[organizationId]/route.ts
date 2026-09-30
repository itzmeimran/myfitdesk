import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { getGatewayClient } from "@/features/payment-gateway/clients";
import { resolveGatewayCredentials } from "@/features/payment-gateway/server/credentials";
import { loadGatewaySecrets } from "@/features/payment-gateway/server/secrets";
import { processGatewayEvent } from "@/app/api/webhooks/payments/process-event";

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
async function handlePOST(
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

  const outcome = await processGatewayEvent(supabase, { organizationId, provider, event });

  // Recorded either way, and only ever on the event row: this route must
  // still answer 200 (an error makes the gateway retry forever, plan.md
  // §12.4), so the event row is the only place a failure can be seen. An
  // owner retries it from Settings — see processGatewayEvent and
  // retryGatewayEvent for why the retry has to be ours.
  await supabase
    .from("payment_provider_events")
    .update(
      outcome.ok
        ? { processed_at: new Date().toISOString(), processing_error: null, attempts: 1 }
        : { processing_error: outcome.error, attempts: 1 },
    )
    .eq("id", inserted.id);

  return NextResponse.json({ ok: true });
}

export const POST = withApiMonitoring(handlePOST);
