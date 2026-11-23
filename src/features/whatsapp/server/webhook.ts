import "server-only";
import crypto from "node:crypto";

/** Verifies Meta's `X-Hub-Signature-256` header over the raw request body.
 * Must run on the raw (unparsed) body — signing happens before JSON
 * serialization on Meta's side, so re-serializing a parsed body would
 * produce a different signature. */
export function verifyWebhookSignature(rawBody: string, signatureHeader: string | null, appSecret: string): boolean {
  if (!signatureHeader?.startsWith("sha256=")) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signatureHeader);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Meta sends webhook timestamps as Unix **seconds**, usually as a string
 * ("1694512345"). Those land in `sent_at`/`delivered_at`/`read_at`, which
 * are `timestamptz` — and Postgres rejects a bare epoch string outright
 * (`pg_input_is_valid('1694512345','timestamptz')` is false on this
 * project's own database). Every status update therefore failed, silently,
 * because the route never checked the error. Convert here, once, so no
 * caller has to remember.
 *
 * Falls back to "now" for a missing or unparseable value rather than
 * writing something invalid — the delivery state is worth recording even
 * when its exact instant is not trustworthy.
 */
export function metaTimestampToIso(raw: unknown): string {
  const seconds = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : Number.NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return new Date().toISOString();
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

export type WhatsAppStatusEvent = {
  phoneNumberId: string;
  metaMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  errorCode: string | null;
  errorMessage: string | null;
  timestamp: string;
  callbackData: string | null;
};

export type WhatsAppInboundEvent = {
  phoneNumberId: string;
  from: string;
  metaMessageId: string;
  timestamp: string;
  textBody: string | null;
  contextMessageId: string | null;
};

export type ParsedWebhookPayload = {
  statuses: WhatsAppStatusEvent[];
  inbound: WhatsAppInboundEvent[];
};

/** Status events from a managed shared number must resolve through the
 * outbound Meta message id; own-WABA and inbound events can still resolve
 * through their unique phone number id. Keeping the precedence pure makes
 * the tenant-routing rule directly testable outside a Route Handler. */
export function resolveWebhookOrganizationId(
  event: { phoneNumberId: string; metaMessageId?: string },
  orgIdByPhoneNumberId: ReadonlyMap<string, string>,
  orgIdByMetaMessageId: ReadonlyMap<string, string>,
): string | null {
  return (
    (event.metaMessageId ? orgIdByMetaMessageId.get(event.metaMessageId) : undefined) ??
    orgIdByPhoneNumberId.get(event.phoneNumberId) ??
    null
  );
}

const STOP_KEYWORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);

/** Supported STOP requests are exact, case-insensitive text commands. Exact
 * matching avoids treating ordinary sentences such as "don't stop" as an
 * opt-out while accepting whitespace and Unicode-width variations. */
export function isWhatsAppStopRequest(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalized = text.normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();
  return STOP_KEYWORDS.has(normalized);
}

/**
 * Parses Meta's webhook payload into a flat list of status/inbound events,
 * resolved against `metadata.phone_number_id` in each `changes[].value` —
 * that id is what the caller uses to look up the owning organization
 * (whatsapp_integrations.phone_number_id is unique per app). Deliberately
 * extracts only what this app stores: no message bodies, no profile names,
 * nothing beyond the phone number and delivery status.
 */
export function parseWhatsAppWebhookPayload(body: unknown): ParsedWebhookPayload {
  const statuses: WhatsAppStatusEvent[] = [];
  const inbound: WhatsAppInboundEvent[] = [];

  const entries = isRecord(body) && Array.isArray(body.entry) ? body.entry : [];
  for (const entry of entries) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;

    for (const change of entry.changes) {
      if (!isRecord(change) || !isRecord(change.value)) continue;
      const value = change.value;
      const metadata = isRecord(value.metadata) ? value.metadata : null;
      const phoneNumberId = typeof metadata?.phone_number_id === "string" ? metadata.phone_number_id : null;
      if (!phoneNumberId) continue;

      if (Array.isArray(value.statuses)) {
        for (const raw of value.statuses) {
          if (!isRecord(raw) || typeof raw.id !== "string") continue;
          const status = raw.status;
          if (status !== "sent" && status !== "delivered" && status !== "read" && status !== "failed") continue;

          const firstError = Array.isArray(raw.errors) && isRecord(raw.errors[0]) ? raw.errors[0] : null;
          statuses.push({
            phoneNumberId,
            metaMessageId: raw.id,
            status,
            errorCode: firstError && "code" in firstError ? String(firstError.code) : null,
            errorMessage: firstError && typeof firstError.title === "string" ? firstError.title : null,
            timestamp: metaTimestampToIso(raw.timestamp),
            callbackData: typeof raw.biz_opaque_callback_data === "string" ? raw.biz_opaque_callback_data : null,
          });
        }
      }

      if (Array.isArray(value.messages)) {
        for (const raw of value.messages) {
          if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.from !== "string") continue;
          inbound.push({
            phoneNumberId,
            from: raw.from,
            metaMessageId: raw.id,
            timestamp: metaTimestampToIso(raw.timestamp),
            textBody:
              raw.type === "text" && isRecord(raw.text) && typeof raw.text.body === "string"
                ? raw.text.body
                : null,
            contextMessageId:
              isRecord(raw.context) && typeof raw.context.id === "string" ? raw.context.id : null,
          });
        }
      }
    }
  }

  return { statuses, inbound };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
