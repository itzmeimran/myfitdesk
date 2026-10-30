import { AdmsBodyError, readAdmsBody, verifyRelayRequest } from "./adms-security";
import { isBioDataUpload, bioDataIdentity, admsEndpoint } from "./adms-protocol";
import { handleAdmsRequest, type AdmsDb } from "./adms-receiver";

export type TrustedAdmsDb = AdmsDb & {
  acceptRelayRequest(serial: string, nonce: string, sentAt: string): Promise<string>;
  authorizeHandback(serial: string, pin: string, type: "1" | "9", no: number): Promise<{ commandId: string; deviceCmdId: number } | null>;
  validateHandback(serial: string, deviceCmdId: number): Promise<boolean>;
  /** The relay noticed the device has gone quiet (0153). */
  reportOffline(serial: string): Promise<void>;
  /**
   * The relay asks whether a gym has this serial. If none does, it is recorded in the platform admin's
   * unclaimed pool; if one does, nothing at all is written: such a ping must never make a linked device
   * look online. Returns whether the serial is linked.
   */
  discover(serial: string): Promise<boolean>;
};
/**
 * A mirrored copy of a device's traffic: the relay sends it to a second environment so the device shows
 * as connected there and its punches are recorded, while another environment owns the device's commands.
 * Everything that would send the device something, change its queue or its ID ledger, or take a
 * face, is switched off here; the signature covers `mfd_mirror`, so only the relay can ask for it.
 */
function mirrorOf(db: TrustedAdmsDb): TrustedAdmsDb {
  return {
    ...db,
    claimCommand: async () => null,
    completeCommand: async () => {},
    stageInventory: async () => false,
    invalidateInventory: async () => {},
    noteIds: async () => {},
    saveFacePhoto: async () => "skipped",
  };
}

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
    // The relay's registry ping: is this serial linked to a gym? An unlinked one is recorded for the
    // platform admin's pool. It carries nothing from the device and changes nothing for a linked one.
    const discover = url.searchParams.get("mfd_discover");
    if (discover !== null) {
      if (discover !== "1" || request.method !== "GET" || admsEndpoint(url.pathname) !== "getrequest" || verified.pin
        || ["mfd_presence", "mfd_mirror", "mfd_handback_check"].some((name) => url.searchParams.has(name))) return response(403);
      const linked = await db.discover(serial);
      return new Response("OK", { headers: { "cache-control": "no-store", "x-essl-known": linked ? "1" : "0" } });
    }
    // The relay's own message, not a device request: it noticed the device has been silent for
    // several seconds. The signature covers the whole URL, so only the relay can send it.
    const presence = url.searchParams.get("mfd_presence");
    if (presence !== null) {
      if (presence !== "offline" || request.method !== "GET" || admsEndpoint(url.pathname) !== "getrequest") return response(403);
      await db.reportOffline(serial);
      return new Response("OK", { headers: { "cache-control": "no-store" } });
    }
    const mirrored = url.searchParams.get("mfd_mirror");
    // A mirror never carries a hand-back or its installation check, and the flag has one valid value.
    if (mirrored !== null && (mirrored !== "1" || verified.pin || url.searchParams.has("mfd_handback_check"))) return response(403);
    const checkId = url.searchParams.get("mfd_handback_check");
    if (checkId !== null) {
      if (request.method !== "GET" || admsEndpoint(url.pathname) !== "getrequest" || !/^2\d{9}$/.test(checkId)) return response(403);
      if (!await db.validateHandback(serial, Number(checkId))) return response(403);
      return new Response("OK", { headers: { "x-essl-handback-command": checkId, "cache-control": "no-store" } });
    }
    let handbackId: number | null = null;
    if (verified.pin) {
      if (!isBioDataUpload(request.method, admsEndpoint(url.pathname), url.searchParams.get("type"))) return response(403);
      const identity = bioDataIdentity(body);
      if (!identity || identity.pin !== verified.pin) return response(403);
      const commandId = await db.authorizeHandback(serial, verified.pin, identity.type, identity.no);
      if (!commandId) return response(403);
      handbackId = commandId.deviceCmdId;
    }
    const forwarded = new Request(request.url, { method: request.method, headers: request.headers, ...(request.method === "POST" ? { body } : {}) });
    const result = await handleAdmsRequest(forwarded, mirrored === "1" ? mirrorOf(db) : db);
    if (result.ok && verified.pin && handbackId !== null) {
      result.headers.set("x-essl-handback-authorized", verified.pin);
      result.headers.set("x-essl-handback-command", String(handbackId));
    }
    return result;
  } catch (error) {
    return response(error instanceof AdmsBodyError ? error.status : 503);
  }
}
