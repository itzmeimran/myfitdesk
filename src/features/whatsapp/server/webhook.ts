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

export type WhatsAppStatusEvent = {
  phoneNumberId: string;
  metaMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  errorCode: string | null;
  errorMessage: string | null;
  timestamp: string;
};

export type WhatsAppInboundEvent = {
  phoneNumberId: string;
  from: string;
  metaMessageId: string;
  timestamp: string;
};

export type ParsedWebhookPayload = {
  statuses: WhatsAppStatusEvent[];
  inbound: WhatsAppInboundEvent[];
};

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
            timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date().toISOString(),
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
            timestamp: typeof raw.timestamp === "string" ? raw.timestamp : new Date().toISOString(),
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
