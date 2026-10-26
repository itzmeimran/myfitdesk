/** Shared by the Cloudflare relay and the app. No Node-only dependencies or secret defaults. */
export const ADMS_MAX_BODY_BYTES = 1024 * 1024;
export const RELAY_MAX_AGE_MS = 60_000;
const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class AdmsBodyError extends Error {
  constructor(public status: number) { super("Invalid device body"); }
}

/** Enforce the limit while streaming, including requests without Content-Length. */
export async function readAdmsBody(request: Request): Promise<string> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > ADMS_MAX_BODY_BYTES)) {
    throw new AdmsBodyError(413);
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > ADMS_MAX_BODY_BYTES) {
        await reader.cancel();
        throw new AdmsBodyError(413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new AdmsBodyError(400); }
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
async function signaturePayload(url: string, method: string, body: string, timestamp: string, nonce: string, pin: string) {
  const parsed = new URL(url);
  const digest = hex(await crypto.subtle.digest("SHA-256", encoder.encode(body)));
  return encoder.encode(JSON.stringify(["essl-relay-v1", method, parsed.pathname + parsed.search, timestamp, nonce, pin, digest]));
}

export async function signRelayRequest(
  url: string, method: string, body: string, secret: string, pin = "", now = Date.now(), nonce = crypto.randomUUID(),
): Promise<Record<string, string>> {
  secret = secret.trim();
  if (secret.length < 32) throw new Error("Relay authentication is not configured");
  const timestamp = String(now);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = hex(await crypto.subtle.sign("HMAC", key, await signaturePayload(url, method, body, timestamp, nonce, pin)));
  return {
    "x-essl-relay-time": timestamp,
    "x-essl-relay-nonce": nonce,
    "x-essl-relay-signature": signature,
    ...(pin ? { "x-essl-handback-pin": pin } : {}),
  };
}

export async function verifyRelayRequest(request: Request, body: string, secret: string, now = Date.now()) {
  secret = secret.trim();
  const timestamp = request.headers.get("x-essl-relay-time") ?? "";
  const nonce = request.headers.get("x-essl-relay-nonce") ?? "";
  const signature = request.headers.get("x-essl-relay-signature") ?? "";
  const pin = request.headers.get("x-essl-handback-pin") ?? "";
  if (secret.length < 32 || !/^\d{13}$/.test(timestamp) || !UUID.test(nonce) || !/^[0-9a-f]{64}$/.test(signature)
    || Math.abs(now - Number(timestamp)) > RELAY_MAX_AGE_MS) return null;
  if (pin && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(pin)) return null;
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = new Uint8Array(signature.match(/../g)!.map((b) => parseInt(b, 16)));
  if (!await crypto.subtle.verify("HMAC", key, bytes, await signaturePayload(request.url, request.method, body, timestamp, nonce, pin))) return null;
  return { nonce, sentAt: new Date(Number(timestamp)).toISOString(), pin };
}

function normalizedIp(ip: string): string | null {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split(".");
    return parts.every((p) => String(Number(p)) === p && Number(p) <= 255) ? ip : null;
  }
  if (!/^[0-9a-f:]+$/i.test(ip) || !ip.includes(":")) return null;
  try { return new URL(`http://[${ip}]`).hostname.toLowerCase(); } catch { return null; }
}

/** Exact serial/network pairs. Never learn an address from an unauthenticated request. */
export function deviceNetworkAllowed(configuration: string | undefined, serial: string, ip: string | null): boolean {
  if (!configuration || configuration.length > 65_536 || !ip) return false;
  const address = normalizedIp(ip);
  if (!address) return false;
  try {
    const rules: unknown = JSON.parse(configuration);
    if (!rules || typeof rules !== "object" || Array.isArray(rules) || !Object.hasOwn(rules, serial)) return false;
    const ips = (rules as Record<string, unknown>)[serial];
    return Array.isArray(ips) && ips.length <= 16 && ips.some((value) => typeof value === "string" && normalizedIp(value) === address);
  } catch { return false; }
}
