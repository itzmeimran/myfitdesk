import {
  admsEndpoint,
  admsReply,
  admsTable,
  bioHandbackCommand,
  classifyAdmsRequest,
  isBioDataUpload,
  isRelayCommandId,
  parseBioDataUpload,
  parseDeviceCmdResults,
  relayCommandId,
  withoutTemplate,
} from "../../../src/features/smart-access/adms-protocol";
import { DeviceDesk, deskClient, type Desk } from "./desk";

export { DeviceDesk };

/**
 * eSSL ADMS relay (Cloudflare Worker, served at push.myfitdesk.app).
 *
 * In T&A Push mode eSSL devices push over plain HTTP on port 80 only (tested
 * 2026-10-21). Vercel answers plain HTTP with a redirect to HTTPS, which the
 * devices don't follow, so their requests never reach the app. In AC Push mode
 * (2026-10-24) the same device speaks HTTPS instead: with Domain Name on it dials
 * port 443 and sends SNI (measured 2026-10-25), so Cloudflare serves it directly;
 * with a bare IP it sends no SNI and Cloudflare would refuse it. This Worker takes
 * the device's request and forwards it unchanged over HTTPS to the app's /iclock
 * receiver, then hands the reply back.
 *
 * It makes no decisions about attendance. It does these on its own:
 *   - the FRONT DESK (src/desk.ts): when the app has nothing queued for a device, a routine
 *     check-in is answered "OK" here and never reaches the app. A check-in is forwarded when
 *     the app has announced work for that device (see /_desk/signal below) and, whatever
 *     happens, once a minute as a heartbeat. An idle check-in is not answered at once but held
 *     open, and answered the moment work is announced, so a command reaches the device in well
 *     under a second without it asking every second or using the app's CPU;
 *   - refuses anything that isn't GET/POST /iclock/<endpoint> with a valid
 *     serial, so junk never costs an app invocation;
 *   - never forwards face/fingerprint/photo uploads: it answers "OK" so the
 *     device stops resending them, and drops the body;
 *   - answers 503 when the app can't be reached or replies badly, so the device
 *     keeps the records and sends them again later (it buffers while offline).
 */

export type Env = {
  /** Where the /iclock receiver lives, e.g. "https://www.myfitdesk.app". No trailing slash. */
  UPSTREAM_ORIGIN: string;
  /** Vercel "Protection Bypass for Automation" secret, only needed for a protected (dev) upstream. */
  VERCEL_PROTECTION_BYPASS?: string;
  /** The Durable Object namespace of the front desk. Without it the relay forwards everything, as before. */
  DESK?: { idFromName(name: string): unknown; get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> } };
  /** Shared secret the app's database sends to /_desk/signal. Without it that endpoint does not exist. */
  DESK_SECRET?: string;
  /**
   * The longest an idle check-in may be held open, in seconds (0 or unset: answer at once, as
   * before). Each device starts shorter and grows towards this while it keeps waiting.
   */
  HOLD_SECONDS?: string;
  /** Seconds a device pauses between check-ins. Default 2 when holding, 3 when not. */
  POLL_DELAY_SECONDS?: string;
  /** "off" is the kill switch: the desk is ignored, every check-in is forwarded and the app asks for 60 s again. */
  FRONT_DESK?: string;
};

/** The desk for this request, or null when there is none or it has been switched off. */
function deskFor(env: Env): Desk | null {
  return env.DESK && env.FRONT_DESK !== "off" ? deskClient(env.DESK) : null;
}

/** The longest hold the desk accepts; a device waiting longer than a minute is not a plan. */
const MAX_HOLD_SECONDS = 55;

function holdMillis(env: Env): number {
  const seconds = Number(env.HOLD_SECONDS ?? "0");
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_HOLD_SECONDS) * 1000 : 0;
}

function pollDelaySeconds(env: Env): number {
  const set = Number(env.POLL_DELAY_SECONDS ?? "");
  if (Number.isInteger(set) && set >= 1 && set <= 30) return set;
  return holdMillis(env) > 0 ? 2 : 3;
}

const MAX_BODY_BYTES = 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;
const SERIAL_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function text(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Compares two strings without stopping at the first difference. */
function sameSecret(given: string, expected: string): boolean {
  let diff = given.length === expected.length ? 0 : 1;
  const length = Math.max(given.length, expected.length);
  for (let i = 0; i < length; i++) diff |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * POST /_desk/signal  {"serial": "..."}  with header x-desk-secret: the app's database says
 * "this device has a command waiting", so the next check-in is forwarded instead of answered
 * here. Does not exist (404) unless DESK and DESK_SECRET are configured.
 */
export async function signal(request: Request, env: Env, desk: Desk | null = deskFor(env)): Promise<Response> {
  if (!desk || !env.DESK_SECRET) return text("Not Found", 404);
  if (request.method !== "POST") return text("Method Not Allowed", 405);
  if (!sameSecret(request.headers.get("x-desk-secret") ?? "", env.DESK_SECRET)) return text("Not Found", 404);
  const body = (await request.json().catch(() => null)) as { serial?: unknown } | null;
  const serial = typeof body?.serial === "string" ? body.serial : "";
  if (!SERIAL_PATTERN.test(serial)) return text("Bad Request", 400);
  try {
    await desk.signal(serial);
  } catch {
    return text("Desk unavailable", 503);
  }
  return text("OK");
}

/**
 * A face a device just captured for a remote enrolment (AC Push, `POST /iclock/cdata?type=BioData`).
 * The device does not keep it: it expects the server to give it back (see adms-protocol.ts). So the
 * template is held in the desk's memory for the device's next check-in and handed back as a
 * `DATA UPDATE biodata` command, and never travels on: the app only gets the upload with the
 * template cut out (the photo is still in it, for the member's profile picture). The device is
 * told OK either way; if the hand-back is lost the enrolment is simply repeated.
 */
async function bioDataUpload(request: Request, url: URL, env: Env, fetchImpl: typeof fetch, desk: Desk | null, serial: string): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return text("Payload Too Large", 413);
  const bio = parseBioDataUpload(raw);
  if (bio && desk) {
    try {
      await desk.putHandback(serial, `C:${relayCommandId(Date.now())}:${bioHandbackCommand(bio)}\n`);
    } catch {
      // Nothing to hold it in: the device keeps no face, and the enrolment has to be repeated.
    }
  }
  try {
    const headers: Record<string, string> = { "x-essl-relay": "1" };
    const contentType = request.headers.get("content-type");
    if (contentType) headers["content-type"] = contentType;
    if (env.VERCEL_PROTECTION_BYPASS) headers["x-vercel-protection-bypass"] = env.VERCEL_PROTECTION_BYPASS;
    await fetchImpl(`${env.UPSTREAM_ORIGIN.replace(/\/+$/, "")}${url.pathname}${url.search}`, {
      method: "POST",
      headers,
      body: withoutTemplate(raw),
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    // The photo is a nicety; the device is not made to resend a face for it.
  }
  return text("OK");
}

export async function relay(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
  desk: Desk | null = deskFor(env),
): Promise<Response> {
  const url = new URL(request.url);
  const endpoint = admsEndpoint(url.pathname);
  if (endpoint === null) return text("Not Found", 404);
  if (request.method !== "GET" && request.method !== "POST") return text("Method Not Allowed", 405);

  const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "";
  if (!SERIAL_PATTERN.test(serial)) return text("Bad Request", 400);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  if (isBioDataUpload(request.method, endpoint, url.searchParams.get("type"))) {
    return bioDataUpload(request, url, env, fetchImpl, desk, serial);
  }

  const kind = classifyAdmsRequest(request.method, endpoint, admsTable(url.searchParams));
  if (kind === "biometric-upload") return text("OK");

  // An access-control (AC Push) device registers and asks for its session options at the start of
  // every session. Both answers depend on the serial alone, so the front desk gives them itself
  // and they never cost an app invocation. With the desk off they are forwarded like anything else.
  if (desk && (kind === "registry" || kind === "session-options")) {
    return text(admsReply(kind, serial, "", pollDelaySeconds(env)));
  }

  // A routine check-in with nothing waiting is answered here. If the desk cannot be reached
  // the check-in is forwarded as usual: it must never be the reason a command is missed.
  let polled: { version: number } | null = null;
  if (desk && endpoint === "getrequest" && request.method === "GET") {
    try {
      const decision = await desk.poll(serial, holdMillis(env));
      // A face the device just captured is given back first, before anything else is decided.
      if (decision.handback) return text(decision.handback);
      if (!decision.forward) return text("OK");
      polled = { version: decision.version };
    } catch {
      polled = null;
    }
  }

  const body = request.method === "POST" ? await request.text() : undefined;
  if (body !== undefined && body.length > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  // The device's report of a hand-back the relay itself gave it is the relay's to answer: the app
  // has no command with that id, and an error back would make the device report it again.
  if (endpoint === "devicecmd" && body !== undefined) {
    const reported = parseDeviceCmdResults(body);
    if (reported.length > 0 && reported.every((result) => isRelayCommandId(result.deviceCmdId))) return text("OK");
  }

  const headers: Record<string, string> = { "x-essl-relay": "1" };
  const contentType = request.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  const userAgent = request.headers.get("user-agent");
  if (userAgent) headers["user-agent"] = userAgent;
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp) headers["x-forwarded-for"] = clientIp;
  if (env.VERCEL_PROTECTION_BYPASS) headers["x-vercel-protection-bypass"] = env.VERCEL_PROTECTION_BYPASS;
  // Tells the app how often the device may be asked to check in: the routine calls stop here.
  if (desk) headers["x-essl-front-desk"] = String(pollDelaySeconds(env));

  const origin = env.UPSTREAM_ORIGIN.replace(/\/+$/, "");
  let upstream: Response;
  try {
    upstream = await fetchImpl(`${origin}${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body,
      // A redirect here means a misconfigured upstream; following it would turn a POST into a GET.
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return text("Upstream unavailable", 503);
  }

  if (!upstream.ok) return text("Upstream unavailable", 503);
  const reply = await upstream.text();
  if (desk) {
    try {
      // A forwarded check-in that came back with a command: more may follow. One that came back
      // "OK": the queue is empty, unless the app announced something while it was being answered.
      if (polled) await desk.settle(serial, polled.version, reply.startsWith("C:"));
      // The device just reported a result: the next command may already be waiting.
      else if (endpoint === "devicecmd") await desk.result(serial);
    } catch {
      // The heartbeat will correct the desk.
    }
  }
  return text(reply, upstream.status);
}

const worker = {
  fetch(request: Request, env: Env) {
    if (new URL(request.url).pathname === "/_desk/signal") return signal(request, env);
    return relay(request, env);
  },
};

export default worker;
