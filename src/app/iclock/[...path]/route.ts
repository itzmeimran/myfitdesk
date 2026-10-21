import {
  admsEndpoint,
  admsRecordLines,
  admsReply,
  classifyAdmsRequest,
  parseAttlog,
} from "@/features/smart-access/adms-protocol";

/**
 * eSSL / ZKTeco ADMS push receiver — OBSERVATION ONLY (Smart Access).
 *
 * A device's Cloud Server Setting points at this host; its firmware calls
 * /iclock/cdata[.aspx], /iclock/getrequest[.aspx] and so on (see
 * features/smart-access/adms-protocol.ts). This route exists to see what real
 * devices send to production. It:
 *   - writes one "[essl-adms]" line per request to the function log, and
 *   - answers with the replies the protocol expects, so the device keeps
 *     talking (handshake options, "OK: <count>" for uploads, "OK" otherwise).
 *
 * It stores nothing, touches no database, never sends a device command, and
 * never logs face/fingerprint/photo payloads (only their size). It does not
 * attribute anything to a gym: a device identifies itself by serial number
 * alone, and the serial → gym registry is not built yet.
 *
 * The handshake asks for a command poll once a minute (not every few seconds)
 * to keep invocations low; punches are still pushed in real time.
 *
 * Not in the proxy matcher (src/proxy.ts), so no session or auth work runs.
 */

const MAX_BODY_BYTES = 1024 * 1024;
const LOGGED_PUNCHES = 5;
const POLL_SECONDS = 60;
const SERIAL_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function text(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

async function handle(request: Request) {
  const url = new URL(request.url);
  const endpoint = admsEndpoint(url.pathname);
  if (endpoint === null) return text("Not Found", 404);

  const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "";
  if (!SERIAL_PATTERN.test(serial)) return text("Bad Request", 400);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return text("Payload Too Large", 413);
  const body = request.method === "POST" ? await request.text() : "";
  if (body.length > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  const table = (url.searchParams.get("table") ?? "").toUpperCase() || null;
  const kind = classifyAdmsRequest(request.method, endpoint, table);

  const entry: Record<string, unknown> = {
    kind,
    method: request.method,
    path: url.pathname,
    sn: serial,
    table,
    ua: request.headers.get("user-agent"),
    bytes: body.length,
  };
  const info = url.searchParams.get("INFO");
  if (info) entry.info = info.slice(0, 200);
  const pushver = url.searchParams.get("pushver");
  if (pushver) entry.pushver = pushver;
  if (kind === "upload") {
    entry.records = admsRecordLines(body).length;
    if (table === "ATTLOG") entry.punches = parseAttlog(body).slice(0, LOGGED_PUNCHES);
  }
  console.log(`[essl-adms] ${JSON.stringify(entry)}`);

  return text(admsReply(kind, serial, body, POLL_SECONDS));
}

export const GET = handle;
export const POST = handle;
