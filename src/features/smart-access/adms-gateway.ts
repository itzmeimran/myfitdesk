import { AdmsBodyError, readAdmsBody, verifyRelayRequest } from "./adms-security";
import { isBioDataUpload, admsEndpoint } from "./adms-protocol";
import { handleAdmsRequest, type AdmsDb } from "./adms-receiver";

export type TrustedAdmsDb = AdmsDb & {
  acceptRelayRequest(serial: string, nonce: string, sentAt: string): Promise<string>;
  authorizeHandback(serial: string, pin: string): Promise<string | null>;
};
const response = (status: number) => new Response(status === 503 ? "Service Unavailable" : "Forbidden", {
  status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
});

/** The public route must pass this gate before constructing a service client or calling the receiver. */
export async function handleTrustedAdmsRequest(request: Request, secret: string | undefined, createDb: () => TrustedAdmsDb): Promise<Response> {
  if (!secret || secret.length < 32) return response(503);
  if (request.method !== "GET" && request.method !== "POST") return response(405);
  if (!request.headers.has("x-essl-relay-signature")) return response(403);
  const url = new URL(request.url);
  const serial = (url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "").toUpperCase();
  if (!/^[A-Z0-9_-]{1,64}$/.test(serial) || admsEndpoint(url.pathname) === null) return response(403);
  try {
    const body = await readAdmsBody(request);
    const verified = await verifyRelayRequest(request, body, secret);
    if (!verified) return response(403);
    const db = createDb();
    const admission = await db.acceptRelayRequest(serial, verified.nonce, verified.sentAt);
    if (admission !== "accepted") return response(admission === "rate_limited" ? 429 : 403);
    if (verified.pin) {
      if (!isBioDataUpload(request.method, admsEndpoint(url.pathname), url.searchParams.get("type"))) return response(403);
      const commandId = await db.authorizeHandback(serial, verified.pin);
      if (!commandId) return response(403);
    }
    const forwarded = new Request(request.url, { method: request.method, headers: request.headers, ...(request.method === "POST" ? { body } : {}) });
    const result = await handleAdmsRequest(forwarded, db);
    if (result.ok && verified.pin) result.headers.set("x-essl-handback-authorized", verified.pin);
    return result;
  } catch (error) {
    return response(error instanceof AdmsBodyError ? error.status : 503);
  }
}
