"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createServiceClient } from "@/core/db/service-client";
import { checkRateLimit } from "@/core/rate-limit";
import { getGatewayClient } from "@/features/payment-gateway/clients";
import { processGatewayEvent } from "@/app/api/webhooks/payments/process-event";

/**
 * Owner-triggered retry of a gateway webhook event whose processing failed
 * (audit finding M-12).
 *
 * Lives outside src/features/** — like dashboard/staff/actions.ts and the
 * webhooks themselves — because settling a payment from a stored event is
 * exactly what the webhook does, and that needs the service client:
 * payments UPDATE is owner-only under 0025, and the event row itself is in
 * a table with no policies for any client role at all.
 *
 * The service client bypasses RLS, so the authorization is done here in
 * full and in this order: the caller must be an owner, and the event must
 * belong to *their* organization. The event id is the only thing taken from
 * the request, and it is never used except to load a row that is then
 * checked against the caller's own org.
 */

export type RetryGatewayEventResult = { error: string | null; note?: string };

export async function retryGatewayEvent(eventId: string): Promise<RetryGatewayEventResult> {
  const parsedId = z.string().uuid().safeParse(eventId);
  if (!parsedId.success) return { error: "Invalid event." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can retry a payment event." };
  }

  if (!(await checkRateLimit(`gateway-event:retry:${ctx.organization.id}`, 20, 10 * 60 * 1000))) {
    return { error: "Too many retries. Wait a few minutes and try again." };
  }

  const service = createServiceClient();

  const { data: event, error: loadError } = await service
    .from("payment_provider_events")
    .select("id, provider, organization_id, payload, signature_verified, processed_at, attempts")
    .eq("id", parsedId.data)
    .maybeSingle();

  if (loadError) return { error: `Couldn't load that event: ${loadError.message}` };
  if (!event) return { error: "Event not found." };
  // The membership check the service client skipped.
  if (event.organization_id !== ctx.organization.id) return { error: "Event not found." };
  if (event.processed_at) return { error: null, note: "That event has already been processed." };
  // A payload this app never verified must never be acted on, whatever the
  // owner asks for. Nothing writes such a row today; this is the guard that
  // keeps it that way.
  if (!event.signature_verified) {
    return { error: "That event's signature was never verified, so it can't be processed." };
  }
  if (event.provider !== "razorpay" && event.provider !== "phonepe") {
    return { error: "Unknown payment provider on that event." };
  }

  const client = getGatewayClient(event.provider);
  const parsed = client.parseStoredEvent(event.payload as Record<string, unknown>);
  if (!parsed) return { error: "That event's stored payload can't be read." };

  const outcome = await processGatewayEvent(service, {
    organizationId: ctx.organization.id,
    provider: event.provider,
    event: parsed,
  });

  const attempts = (event.attempts ?? 0) + 1;
  await service
    .from("payment_provider_events")
    .update(
      outcome.ok
        ? { processed_at: new Date().toISOString(), processing_error: null, attempts }
        : { processing_error: outcome.error, attempts },
    )
    .eq("id", event.id);

  // Confirming a payment changes what both of these screens show.
  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/payments");

  return outcome.ok ? { error: null, note: outcome.note } : { error: outcome.error };
}
