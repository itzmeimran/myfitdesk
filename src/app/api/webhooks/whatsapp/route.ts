import { type NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/core/db/service-client";
import { serverEnv } from "@/core/config/server";
import { isMissingColumnError } from "@/core/db/missing-table";
import { parseWhatsAppWebhookPayload, verifyWebhookSignature } from "@/features/whatsapp/server/webhook";
import type { Database } from "@/core/db/database.types";

type WhatsAppMessageUpdate = Database["public"]["Tables"]["whatsapp_messages"]["Update"];

/**
 * Which stored statuses each incoming status is allowed to replace —
 * a message only ever moves forward along queued → processing → sent →
 * delivered → read. `failed` is absent because it is terminal and always
 * wins (Meta only reports it when the send genuinely did not land), which
 * `undefined` here means: apply with no status filter at all.
 */
type StoredStatus = Database["public"]["Tables"]["whatsapp_messages"]["Row"]["status"];

const OVERWRITABLE_BY_STATUS: Record<"sent" | "delivered" | "read" | "failed", StoredStatus[] | undefined> = {
  sent: ["queued", "processing"],
  delivered: ["queued", "processing", "sent"],
  read: ["queued", "processing", "sent", "delivered"],
  failed: undefined,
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

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode === "subscribe" && token && serverEnv.META_VERIFY_TOKEN && token === serverEnv.META_VERIFY_TOKEN) {
    return new NextResponse(challenge ?? "", { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(request: NextRequest) {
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

  const phoneNumberIds = [...new Set([...statuses, ...inbound].map((event) => event.phoneNumberId))];
  const { data: integrations } = await supabase
    .from("whatsapp_integrations")
    .select("organization_id, phone_number_id")
    .in("phone_number_id", phoneNumberIds);
  const orgIdByPhoneNumberId = new Map((integrations ?? []).map((row) => [row.phone_number_id, row.organization_id]));

  // Best-effort "last webhook received" stamp for the Health section — never
  // lets a failure here affect the actual status/inbound processing below.
  // Column may not exist yet on a deployment that hasn't applied migration
  // 0075 (isMissingColumnError swallows that silently, same degrade-open
  // shape as everything else that reads/writes it).
  const seenOrgIds = [...new Set([...orgIdByPhoneNumberId.values()])];
  if (seenOrgIds.length > 0) {
    const { error: stampError } = await supabase
      .from("whatsapp_integrations")
      .update({ last_webhook_at: new Date().toISOString() })
      .in("organization_id", seenOrgIds);
    if (stampError && !isMissingColumnError(stampError)) {
      console.error("Failed to stamp last_webhook_at", stampError.message);
    }
  }

  for (const status of statuses) {
    const organizationId = orgIdByPhoneNumberId.get(status.phoneNumberId);
    if (!organizationId) continue; // event for a phone number this app doesn't recognize — ignore

    // The per-status timestamp column is always recorded, but `status`
    // itself is only ever moved forward. Meta does not guarantee delivery
    // order, and it retries: a late `delivered` arriving after `read` would
    // otherwise walk the message backwards and make the history lie about
    // what the member actually did.
    const update: WhatsAppMessageUpdate = {};
    if (status.status === "sent") update.sent_at = status.timestamp;
    if (status.status === "delivered") update.delivered_at = status.timestamp;
    if (status.status === "read") update.read_at = status.timestamp;
    if (status.status === "failed") {
      update.error_code = status.errorCode;
      update.error_message = status.errorMessage;
      update.failed_at = status.timestamp;
    }

    // `failed` is terminal and always wins; otherwise only overwrite a
    // status this one ranks above.
    const overwritable = OVERWRITABLE_BY_STATUS[status.status];
    const forward = supabase
      .from("whatsapp_messages")
      .update({ ...update, status: status.status })
      .eq("organization_id", organizationId)
      .eq("meta_message_id", status.metaMessageId);

    const { data: advanced, error } = await (overwritable ? forward.in("status", overwritable) : forward).select("id");

    if (error) {
      console.error(
        `Failed to record WhatsApp status "${status.status}" for message ${status.metaMessageId}`,
        error.message,
      );
      continue;
    }

    // Matched nothing: either this event arrived out of order (a late
    // `delivered` behind a `read`) or it is for a message this app never
    // sent. Record the event's own timestamp column anyway — it carries
    // real information — without touching `status`.
    if ((advanced ?? []).length === 0 && Object.keys(update).length > 0) {
      const { error: stampError } = await supabase
        .from("whatsapp_messages")
        .update(update)
        .eq("organization_id", organizationId)
        .eq("meta_message_id", status.metaMessageId);
      if (stampError) {
        console.error(
          `Failed to record WhatsApp ${status.status} timestamp for message ${status.metaMessageId}`,
          stampError.message,
        );
      }
    }
  }

  for (const event of inbound) {
    const organizationId = orgIdByPhoneNumberId.get(event.phoneNumberId);
    if (!organizationId) continue;

    // Records that contact happened, not the message body — no scheduled
    // job or inbox reads this today, and it must never carry more personal
    // content than this app actually uses (Feature 8: "don't store
    // unnecessary personal data").
    const { error } = await supabase.from("whatsapp_messages").insert({
      organization_id: organizationId,
      phone_number_e164: event.from,
      message_type: "text",
      direction: "inbound",
      status: "delivered",
      meta_message_id: event.metaMessageId,
    });
    // Meta retries webhook deliveries; a duplicate insert on the same
    // meta_message_id is expected and safe to ignore.
    if (error && error.code !== "23505") {
      console.error("Failed to record inbound WhatsApp message", error.message);
    }
  }

  return NextResponse.json({ ok: true });
}
