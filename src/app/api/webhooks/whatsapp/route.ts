import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingColumnError } from "@/core/db/missing-table";
import {
  parseWhatsAppWebhookPayload,
  resolveWebhookOrganizationId,
  isWhatsAppStopRequest,
  verifyWebhookSignature,
} from "@/features/whatsapp/server/webhook";
import type { Database } from "@/core/db/database.types";
import { consumePlatformInbox } from './platform-inbox';
import { timingSafeEqual } from 'node:crypto';
import { setWhatsAppContactPreference } from "@/features/whatsapp/contact-preferences";

type WhatsAppMessageUpdate = Database["public"]["Tables"]["whatsapp_messages"]["Update"];

/**
 * Which stored statuses each incoming status is allowed to replace —
 * a message only ever moves forward along queued → processing → sent →
 * delivered → read. A failure can finalize an undelivered attempt, but
 * must never overwrite delivery/read evidence from an earlier callback.
 */
type StoredStatus = Database["public"]["Tables"]["whatsapp_messages"]["Row"]["status"];

const OVERWRITABLE_BY_STATUS: Record<"sent" | "delivered" | "read" | "failed", StoredStatus[] | undefined> = {
  sent: ["queued", "processing"],
  delivered: ["queued", "processing", "sent"],
  read: ["queued", "processing", "sent", "delivered"],
  failed: ["queued", "processing", "sent", "failed", "skipped"],
};

// Meta's webhook endpoint for this app's WhatsApp Cloud API subscription.
// Lives outside src/features/** on purpose: Meta calls this directly, with
// no signed-in user, so it's one of the carve-outs allowed to use the
// service client (see eslint.config.mjs) — same reasoning as
// src/app/dashboard/staff/actions.ts. The tenant for every event is
// resolved from `phone_number_id` in the payload, looked up in
// whatsapp_integrations — never trusted from any request parameter Meta
// didn't itself compute, matching the multi-tenant isolation this
// integration requires everywhere else.

async function handleGET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const expected = Buffer.from(serverEnv.META_VERIFY_TOKEN ?? '');
  const provided = Buffer.from(token ?? '');
  if (mode === "subscribe" && expected.length > 0 && expected.length === provided.length && timingSafeEqual(expected, provided)) {
    return new NextResponse(challenge ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

async function handlePOST(request: NextRequest) {
  if (!serverEnv.META_APP_SECRET) {
    return new NextResponse("Not configured", { status: 503 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  if (!verifyWebhookSignature(rawBody, signature, serverEnv.META_APP_SECRET)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }

  const { statuses, inbound } = parseWhatsAppWebhookPayload(payload);
  if (statuses.length === 0 && inbound.length === 0) {
    return NextResponse.json({ ok: true });
  }

  const supabase = createServiceClient();
  const platformInbox = await consumePlatformInbox(supabase, payload, statuses, serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID);

  const phoneNumberIds = [...new Set([...statuses, ...inbound].map((event) => event.phoneNumberId))];
  const { data: integrations } = await supabase
    .from("whatsapp_integrations")
    .select("organization_id, phone_number_id")
    .in("phone_number_id", phoneNumberIds);
  const orgIdByPhoneNumberId = new Map(
    (integrations ?? []).flatMap((row) =>
      row.phone_number_id ? [[row.phone_number_id, row.organization_id] as const] : [],
    ),
  );

  // A gym's own WABA can be resolved by phone_number_id. MyFitDesk's managed
  // sender cannot: every tenant shares the same env-configured number and it
  // is deliberately not copied into every whatsapp_integrations row (the
  // column is unique). Status callbacks already carry the outbound Meta
  // message id, so use the row created at send time as the tenant boundary.
  const statusMessageIds = [...new Set(statuses.map((status) => status.metaMessageId))];
  const { data: statusMessages, error: statusLookupError } = statusMessageIds.length
    ? await supabase
        .from("whatsapp_messages")
        .select("id, organization_id, meta_message_id")
        .in("meta_message_id", statusMessageIds)
    : { data: [], error: null };
  if (statusLookupError) {
    console.error("Failed to resolve WhatsApp status webhook messages", statusLookupError.message);
    return new NextResponse("Retry status lookup", { status: 503 });
  }
  const orgIdByMetaMessageId = new Map(
    (statusMessages ?? []).flatMap((row) => (row.meta_message_id ? [[row.meta_message_id, row.organization_id] as const] : [])),
  );
  const rowIdByMetaMessageId = new Map(
    (statusMessages ?? []).flatMap((row) => (row.meta_message_id ? [[row.meta_message_id, row.id] as const] : [])),
  );

  // Every durable queue send puts its row UUID in Meta's opaque callback
  // field. This closes the worker-crash/response-loss gap: if Meta accepted
  // the message but the process died before saving its returned message ID,
  // the signed webhook can still attach that ID and advance the exact row
  // rather than leaving it to be retried as an apparently unsent job.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const callbackRowIds = [
    ...new Set(statuses.map((status) => status.callbackData).filter((value): value is string => Boolean(value && UUID.test(value)))),
  ];
  const { data: callbackRows, error: callbackLookupError } = callbackRowIds.length
    ? await supabase
        .from("whatsapp_messages")
        .select("id, organization_id")
        .eq("direction", "outbound")
        .in("id", callbackRowIds)
    : { data: [], error: null };
  if (callbackLookupError) {
    console.error("Failed to resolve WhatsApp callback rows", callbackLookupError.message);
    return new NextResponse("Retry callback lookup", { status: 503 });
  }
  const callbackRowById = new Map((callbackRows ?? []).map((row) => [row.id, row]));
  for (const status of statuses) {
    if (!status.callbackData) continue;
    const row = callbackRowById.get(status.callbackData);
    if (!row) continue;
    orgIdByMetaMessageId.set(status.metaMessageId, row.organization_id);
    rowIdByMetaMessageId.set(status.metaMessageId, row.id);
  }

  // Best-effort "last webhook received" stamp for the Health section. The
  // message-id lookup adds managed-sender organizations; phone-number lookup
  // still covers own-WABA status and inbound events.
  const seenOrgIds = [
    ...new Set([...orgIdByPhoneNumberId.values(), ...orgIdByMetaMessageId.values()]),
  ];
  if (seenOrgIds.length > 0) {
    // A managed-only gym may not have an integration row yet. Upsert the
    // observability stamp so its Health panel can report a real webhook,
    // while preserving every existing own-WABA field on conflict.
    const receivedAt = new Date().toISOString();
    const { error: stampError } = await supabase
      .from("whatsapp_integrations")
      .upsert(
        seenOrgIds.map((organizationId) => ({ organization_id: organizationId, last_webhook_at: receivedAt })),
        { onConflict: "organization_id" },
      );
    if (stampError && !isMissingColumnError(stampError)) {
      console.error("Failed to stamp last_webhook_at", stampError.message);
    }
  }

  let statusWriteFailed = false;
  for (const status of statuses) {
    if (platformInbox.consumedStatuses.has(status.metaMessageId)) continue;
    const organizationId = resolveWebhookOrganizationId(status, orgIdByPhoneNumberId, orgIdByMetaMessageId);
    if (!organizationId) continue; // event for a phone number this app doesn't recognize — ignore

    // The per-status timestamp column is always recorded, but `status`
    // itself is only ever moved forward. Meta does not guarantee delivery
    // order, and it retries: a late `delivered` arriving after `read` would
    // otherwise walk the message backwards and make the history lie about
    // what the member actually did.
    const update: WhatsAppMessageUpdate = {};
    const targetRowId = rowIdByMetaMessageId.get(status.metaMessageId);
    if (targetRowId) update.meta_message_id = status.metaMessageId;
    if (status.status === "sent") { update.sent_at = status.timestamp; update.sent_confirmed_at = status.timestamp; }
    if (status.status === "delivered") update.delivered_at = status.timestamp;
    if (status.status === "read") update.read_at = status.timestamp;
    if (status.status === "failed") {
      update.error_code = status.errorCode;
      update.error_message = status.errorMessage;
      update.failed_at = status.timestamp;
    }

    // Recording failure and refunding its debit happen atomically in the
    // database. Duplicate callbacks reuse the original refund ledger entry.
    const overwritable = OVERWRITABLE_BY_STATUS[status.status];
    const forward = supabase
      .from("whatsapp_messages")
      .update({ ...update, status: status.status })
      .eq("organization_id", organizationId);
    const targetedForward = targetRowId ? forward.eq("id", targetRowId) : forward.eq("meta_message_id", status.metaMessageId);

    const { data: advanced, error } = await (overwritable ? targetedForward.in("status", overwritable) : targetedForward).select("id");

    if (error) {
      console.error(
        `Failed to record WhatsApp status "${status.status}" for message ${status.metaMessageId}`,
        error.message,
      );
      statusWriteFailed = true;
      continue;
    }

    // Matched nothing: either this event arrived out of order (a late
    // `delivered` behind a `read`) or it is for a message this app never
    // sent. Record the event's own timestamp column anyway — it carries
    // real information — without touching `status`.
    if (status.status !== "failed" && (advanced ?? []).length === 0 && Object.keys(update).length > 0) {
      const { error: stampError } = await supabase
        .from("whatsapp_messages")
        .update(update)
        .eq("organization_id", organizationId)
        .eq(targetRowId ? "id" : "meta_message_id", targetRowId ?? status.metaMessageId);
      if (stampError) {
        statusWriteFailed = true;
        console.error(
          `Failed to record WhatsApp ${status.status} timestamp for message ${status.metaMessageId}`,
          stampError.message,
        );
      }
    }
  }

  let inboundWriteFailed = false;
  for (const event of inbound) {
    const contactPhone = event.from.startsWith("+") ? event.from : `+${event.from}`;
    const organizationIds = new Set<string>();
    const directOrganizationId = orgIdByPhoneNumberId.get(event.phoneNumberId);
    if (directOrganizationId) organizationIds.add(directOrganizationId);

    // A shared managed number has no tenant encoded in phone_number_id.
    // First prefer an explicit reply context; otherwise apply STOP to every
    // gym that recently messaged this number from the managed sender. That
    // safely honours an ambiguous STOP without leaking or choosing a tenant.
    if (
      organizationIds.size === 0 &&
      event.phoneNumberId === serverEnv.WHATSAPP_MANAGED_PHONE_NUMBER_ID &&
      !platformInbox.consumedInboundMessageIds.has(event.metaMessageId) &&
      isWhatsAppStopRequest(event.textBody)
    ) {
      if (event.contextMessageId) {
        const { data: repliedTo, error: replyError } = await supabase
          .from("whatsapp_messages")
          .select("organization_id")
          .eq("meta_message_id", event.contextMessageId)
          .eq("direction", "outbound");
        if (replyError) {
          console.error("Failed to resolve replied-to WhatsApp STOP", replyError.message);
          inboundWriteFailed = true;
        }
        for (const row of repliedTo ?? []) organizationIds.add(row.organization_id);
      }

      if (organizationIds.size === 0) {
        const recentCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
        const { data: recentMessages, error: recentError } = await supabase
          .from("whatsapp_messages")
          .select("organization_id")
          .eq("phone_number_e164", contactPhone)
          .eq("direction", "outbound")
          .eq("sender_mode", "managed")
          .gte("created_at", recentCutoff)
          .order("created_at", { ascending: false })
          .limit(50);
        if (recentError) {
          console.error("Failed to resolve managed WhatsApp STOP recipients", recentError.message);
          inboundWriteFailed = true;
        }
        for (const row of recentMessages ?? []) organizationIds.add(row.organization_id);
      }
    }

    if (isWhatsAppStopRequest(event.textBody)) {
      for (const organizationId of organizationIds) {
        const preferenceError = await setWhatsAppContactPreference(supabase, {
          organizationId,
          phoneE164: contactPhone,
          status: "opted_out",
          source: "inbound_stop",
          inboundMetaMessageId: event.metaMessageId,
        });
        if (preferenceError) {
          console.error("Failed to record inbound WhatsApp STOP", preferenceError);
          inboundWriteFailed = true;
        }
      }
    }

    // Managed inbound events were consumed by the platform inbox above. Never
    // guess a tenant from the shared number; own-WABA behavior stays unchanged.
    if (!directOrganizationId) continue;

    // Records that contact happened, not the message body — no scheduled
    // job or inbox reads this today, and it must never carry more personal
    // content than this app actually uses (Feature 8: "don't store
    // unnecessary personal data").
    const { error } = await supabase.from("whatsapp_messages").insert({
      organization_id: directOrganizationId,
      phone_number_e164: contactPhone,
      message_type: "text",
      direction: "inbound",
      status: "delivered",
      meta_message_id: event.metaMessageId,
      origin: "webhook_inbound",
    });
    // Meta retries webhook deliveries; a duplicate insert on the same
    // meta_message_id is expected and safe to ignore.
    if (error && error.code !== "23505") {
      console.error("Failed to record inbound WhatsApp message", error.message);
    }
  }

  if (statusWriteFailed || inboundWriteFailed || platformInbox.writeFailed) return new NextResponse("Retry status write", { status: 503 });
  return NextResponse.json({ ok: true });
}

export const GET = withApiMonitoring(handleGET);
export const POST = withApiMonitoring(handlePOST);
