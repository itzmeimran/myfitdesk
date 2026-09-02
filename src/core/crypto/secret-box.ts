import "server-only";
import crypto from "node:crypto";
import { serverEnv } from "@/core/config/server";

const ALGORITHM = "aes-256-gcm";

function getKey(): Buffer {
  if (!serverEnv.WHATSAPP_TOKEN_ENCRYPTION_KEY) {
    throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY is not set.");
  }
  const key = Buffer.from(serverEnv.WHATSAPP_TOKEN_ENCRYPTION_KEY, "base64");
  if (key.length !== 32) {
    throw new Error("WHATSAPP_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (base64-encoded).");
  }
  return key;
}

/**
 * AES-256-GCM, at-rest encryption for secrets that must live in the
 * database (currently: per-gym WhatsApp access tokens — see
 * src/features/whatsapp/server/token.ts). Not tied to WhatsApp specifically;
 * reuse this for any other secret that needs the same treatment.
 */
export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv, authTag, encrypted].map((buf) => buf.toString("base64")).join(".");
}

export function decryptSecret(payload: string): string {
  const [ivB64, authTagB64, encryptedB64] = payload.split(".");
  if (!ivB64 || !authTagB64 || !encryptedB64) {
    throw new Error("Malformed encrypted payload.");
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(authTagB64, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedB64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
