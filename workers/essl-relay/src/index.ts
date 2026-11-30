import {
  admsEndpoint,
  admsReply,
  admsTable,
  bioHandbackCommand,
  classifyAdmsRequest,
  isBioDataUpload,
  isRelayCommandId,
  parseBioDataUpload,
  withoutTemplate,
  withoutUserSecrets,
} from "../../../src/features/smart-access/adms-protocol";
import { DeviceDesk as BaseDeviceDesk, deskClient, type Desk } from "./desk";
import { k90RelayFor, type K90RelayEnv } from "./k90-fingerprint";
import { AdmsBodyError, deviceNetworkAllowed, readAdmsBody, signRelayRequest, verifyRelayRequest } from "../../../src/features/smart-access/adms-security";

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

export type Env = K90RelayEnv & {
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
  /**
   * Optional strict mode, off by default: "strict" refuses a device unless its serial is in
   * DEVICE_NETWORK_ALLOWLIST and it calls from one of the listed addresses. Without it a device is
   * trusted by its serial being linked to a gym, from any address (a gym's address changes, and a new
   * device is not in any list yet), and an unlinked serial is only ever offered to the platform admin.
   */
  NETWORK_PINNING?: string;
  /** "off" is the kill switch for the registry question: every serial is treated as linked, as it was before. */
  REGISTRY_CHECK?: string;
  /** JSON object mapping serials to exact trusted public IP addresses. Only read in strict mode. */
  DEVICE_NETWORK_ALLOWLIST?: string;
  /** Dedicated HMAC key, shared with the app's ESSL_RELAY_SECRET. */
  ESSL_RELAY_SECRET?: string;
  DEVICE_RATE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /**
   * Tables an AC device is asked to push itself (session options `TransTables`). Unset: "Transaction"
   * (door events only). "User Transaction" also pushes changes made on the device menu.
   */
  TRANS_TABLES?: string;
  /**
   * A second environment (e.g. dev while UPSTREAM_ORIGIN is prod) that gets a read-only copy of what is
   * forwarded, so the device shows as connected there and its punches are recorded. It never sends the
   * device anything: only UPSTREAM_ORIGIN's replies reach the device. Needs MIRROR_RELAY_SECRET (that
   * environment's own ESSL_RELAY_SECRET). A failed mirror is ignored.
   */
  MIRROR_ORIGIN?: string;
  MIRROR_RELAY_SECRET?: string;
  /** Vercel automation-bypass secret for the mirror, when it is a protected (dev) deployment. */
  MIRROR_VERCEL_PROTECTION_BYPASS?: string;
};

/** Where one environment is reached, and how this relay proves itself to it. */
type Target = { origin: string; secret: string; bypass?: string };

function mirrorTarget(env: Env): Target | null {
  if (!env.MIRROR_ORIGIN || !env.MIRROR_RELAY_SECRET || env.MIRROR_RELAY_SECRET.length < 32) return null;
  return { origin: env.MIRROR_ORIGIN.replace(/\/+$/, ""), secret: env.MIRROR_RELAY_SECRET, bypass: env.MIRROR_VERCEL_PROTECTION_BYPASS };
}

/** Sends the read-only copy. Never throws and never delays the device: callers hand it to waitUntil. */
async function sendMirror(
  target: Target,
  fetchImpl: typeof fetch,
  method: string,
  pathname: string,
  search: string,
  body: string | undefined,
  base: Record<string, string>,
): Promise<void> {
  try {
    const url = new URL(`${target.origin}${pathname}${search}`);
    url.searchParams.set("mfd_mirror", "1");
    const headers: Record<string, string> = { ...base, ...await signRelayRequest(url.href, method, body ?? "", target.secret) };
    if (target.bypass) headers["x-vercel-protection-bypass"] = target.bypass;
    await fetchImpl(url.href, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch {
    // The mirror is best effort: the device was already answered by the environment that owns it.
  }
}

/**
 * Tells the app a device has gone quiet, so it shows as offline within seconds instead of after the
 * app's own 3-minute rule. Signed like every other relay request; the app answers 200 once it has
 * recorded it. A failure throws, and the desk tries again a few times.
 */
export async function reportDeviceOffline(env: Env, serial: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!env.ESSL_RELAY_SECRET) throw new Error("no relay secret");
  await postOffline({ origin: env.UPSTREAM_ORIGIN.replace(/\/+$/, ""), secret: env.ESSL_RELAY_SECRET, bypass: env.VERCEL_PROTECTION_BYPASS }, serial, fetchImpl);
  // The mirror shows the device offline too, but its failure never makes the report itself fail.
  const mirror = mirrorTarget(env);
  if (mirror) await postOffline(mirror, serial, fetchImpl).catch(() => {});
}

async function postOffline(target: Target, serial: string, fetchImpl: typeof fetch): Promise<void> {
  const url = `${target.origin}/iclock/getrequest?SN=${encodeURIComponent(serial)}&mfd_presence=offline`;
  const headers: Record<string, string> = { "x-essl-relay": "1", ...await signRelayRequest(url, "GET", "", target.secret) };
  if (target.bypass) headers["x-vercel-protection-bypass"] = target.bypass;
  const response = await fetchImpl(url, { headers, redirect: "manual", signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`offline report refused (${response.status})`);
}

/**
 * The Durable Object Cloudflare instantiates (the class name is fixed in wrangler.toml). It is the
 * desk plus the one thing the desk cannot do without a network: tell the app a device went quiet.
 */
export class DeviceDesk extends BaseDeviceDesk {
  private readonly relayEnv: Env;
  constructor(state: ConstructorParameters<typeof BaseDeviceDesk>[0], env: Env) {
    super(state);
    this.relayEnv = env;
  }
  protected override async reportOffline(serial: string): Promise<void> {
    await reportDeviceOffline(this.relayEnv, serial);
  }
}

/**
 * A device pings every 2-3 seconds. The desk does not need every one: telling it about a device at
 * most every few seconds keeps its "heard from" time fresh at a fraction of the Durable Object
 * requests. Per Worker instance, so another instance may touch too; that only means a touch or two
 * more, never a missed one.
 */
const TOUCH_EVERY_MS = 4_000;
const lastTouch = new Map<string, number>();
/** Test hook: forget when each device was last touched. */
export function resetTouchThrottle() { lastTouch.clear(); }

function touchDesk(desk: Desk, serial: string, ctx?: { waitUntil(promise: Promise<unknown>): void }) {
  const now = Date.now();
  if (now - (lastTouch.get(serial) ?? 0) < TOUCH_EVERY_MS) return;
  lastTouch.set(serial, now);
  const sent = desk.touch?.(serial)?.catch(() => {});
  if (sent) ctx?.waitUntil(sent);
}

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
  if (!desk) return text("Not Found", 404);
  if (request.method !== "POST") return text("Method Not Allowed", 405);
  let bodyText: string;
  try { bodyText = await readAdmsBody(request); }
  catch { return text("Bad Request", 400); }
  const vaultAuthorized = Boolean(env.DESK_SECRET && sameSecret(request.headers.get("x-desk-secret") ?? "", env.DESK_SECRET));
  const appAuthorized = Boolean(env.ESSL_RELAY_SECRET && await verifyRelayRequest(request, bodyText, env.ESSL_RELAY_SECRET));
  if (!vaultAuthorized && !appAuthorized) return text("Not Found", 404);
  let body: { serial?: unknown } | null = null;
  try { body = JSON.parse(bodyText) as { serial?: unknown }; } catch { return text("Bad Request", 400); }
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
 * A face or fingerprint just captured for remote enrolment (AC Push, `POST /iclock/cdata?type=BioData`).
 * The device does not keep it: it expects the server to give it back (see adms-protocol.ts). So the
 * template is held in the desk's memory for the device's next check-in and handed back as a
 * `DATA UPDATE biodata` or `templatev10` command, and never travels on: the app only gets the
 * upload with the template cut out (a face photo, when present, can become the profile picture). The device is
 * told OK either way; only a recent matching enrollment authorized by the app is handed back.
 * A missing authorization or lost hand-back requires another enrollment attempt.
 */
async function bioDataUpload(request: Request, url: URL, env: Env, fetchImpl: typeof fetch, desk: Desk | null, serial: string): Promise<Response> {
  const raw = await readAdmsBody(request);
  const bio = parseBioDataUpload(raw);
  if (!bio) {
    // Never log a PIN, template or photo. The field names and lengths are enough to diagnose a
    // firmware payload-shape change without putting biometric data or a person's identity in logs.
    const fields = raw.split(/\t|\r?\n/).map((cell) => {
      const eq = cell.indexOf("=");
      return eq > 0 ? { name: cell.slice(0, eq).trim().toLowerCase().slice(0, 32), length: cell.slice(eq + 1).trim().length } : { name: "<record>", length: cell.length };
    }).slice(0, 20);
    console.error(JSON.stringify({ event: "biometric_handback_parse_failed", bodyLength: raw.length, fields }));
    return text("OK");
  }
  if (!desk) {
    console.error(JSON.stringify({ event: "biometric_handback_desk_unavailable", credential: bio.type === "1" ? "fingerprint" : "face" }));
    return text("OK");
  }
  try {
    const upstreamUrl = `${env.UPSTREAM_ORIGIN.replace(/\/+$/, "")}${url.pathname}${url.search}`;
    const body = withoutTemplate(raw);
    const headers: Record<string, string> = {
      ...await signRelayRequest(upstreamUrl, "POST", body, env.ESSL_RELAY_SECRET!, bio.pin),
      "x-essl-relay": "1",
    };
    const contentType = request.headers.get("content-type");
    if (contentType) headers["content-type"] = contentType;
    if (env.VERCEL_PROTECTION_BYPASS) headers["x-vercel-protection-bypass"] = env.VERCEL_PROTECTION_BYPASS;
    const authorized = await fetchImpl(upstreamUrl, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    // The app checks an active device and an exact, recent, one-use enrollment attempt. A
    // failed request must never cause the relay to install a caller-supplied template.
    if (authorized.ok && authorized.headers.get("x-essl-handback-authorized") === bio.pin) {
      const commandId = Number(authorized.headers.get("x-essl-handback-command"));
      if (isRelayCommandId(commandId)) {
        await desk.putHandback(serial, `C:${commandId}:${bioHandbackCommand(bio)}\n`);
        console.log(JSON.stringify({ event: "biometric_handback_staged", credential: bio.type === "1" ? "fingerprint" : "face" }));
        return text("OK");
      }
    }
    console.error(JSON.stringify({
      event: "biometric_handback_authorization_failed",
      credential: bio.type === "1" ? "fingerprint" : "face",
      upstreamStatus: authorized.status,
      authorizationHeader: authorized.headers.has("x-essl-handback-authorized"),
      commandHeader: authorized.headers.has("x-essl-handback-command"),
    }));
  } catch (error) {
    // A failed authorization never installs the template. The device is not made to resend it.
    console.error(JSON.stringify({
      event: "biometric_handback_staging_failed",
      credential: bio.type === "1" ? "fingerprint" : "face",
      error: error instanceof Error ? error.name : "unknown",
    }));
  }
  return text("OK");
}

const LINKED_TTL_MS = 5 * 60_000;
const UNLINKED_TTL_MS = 60_000;
const REGISTRY_CACHE_MAX = 2000;
const registryCache = new Map<string, { linked: boolean; until: number }>();
class RegistryBusy extends Error {}
/** For tests: forget what this isolate has learned about serials. */
export function resetRegistryCache(): void { registryCache.clear(); }

/**
 * Whether a gym has this serial. Asked of the app with a signed, body-less ping (`mfd_discover`), which
 * also makes the app record an unlinked serial in the platform admin's pool, so a device that has only
 * just been switched on shows up there within a minute. The answer is remembered per isolate: a short
 * time for an unlinked serial (so a link is noticed quickly), longer for a linked one. A serial the app
 * refuses (linked but switched off) counts as linked, so the normal path answers it as it always did.
 * Throws if the app cannot say; the device then retries.
 */
async function serialIsLinked(env: Env, serial: string, fetchImpl: typeof fetch): Promise<boolean> {
  const cached = registryCache.get(serial);
  if (cached && cached.until > Date.now()) return cached.linked;
  // Distinct serials are the only thing that costs an app call, so that is what is bounded.
  if (!(await env.DEVICE_RATE_LIMITER!.limit({ key: "registry-lookup" })).success) throw new RegistryBusy();
  const target = new URL(`${env.UPSTREAM_ORIGIN.replace(/\/+$/, "")}/iclock/getrequest`);
  target.searchParams.set("SN", serial);
  target.searchParams.set("mfd_discover", "1");
  const headers = await signRelayRequest(target.href, "GET", "", env.ESSL_RELAY_SECRET!);
  if (env.VERCEL_PROTECTION_BYPASS) headers["x-vercel-protection-bypass"] = env.VERCEL_PROTECTION_BYPASS;
  const res = await fetchImpl(target.href, { headers, redirect: "manual", signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  // 403: the serial exists but its gym is switched off. Anything else not OK means the app could not answer.
  if (!res.ok && res.status !== 403) throw new Error(`registry ${res.status}`);
  // An app that predates the ping treats it as an ordinary check-in and does not say: that is "linked".
  const linked = res.status === 403 || res.headers.get("x-essl-known") !== "0";
  if (registryCache.size >= REGISTRY_CACHE_MAX) registryCache.clear();
  registryCache.set(serial, { linked, until: Date.now() + (linked ? LINKED_TTL_MS : UNLINKED_TTL_MS) });
  return linked;
}

export async function relay(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
  desk: Desk | null = deskFor(env),
  ctx?: { waitUntil(promise: Promise<unknown>): void },
): Promise<Response> {
  const url = new URL(request.url);
  const endpoint = admsEndpoint(url.pathname);
  if (endpoint === null) return text("Not Found", 404);
  if (request.method !== "GET" && request.method !== "POST") return text("Method Not Allowed", 405);

  const serial = (url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "").toUpperCase();
  if (!SERIAL_PATTERN.test(serial)) return text("Bad Request", 400);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  const strict = env.NETWORK_PINNING === "strict";
  if (!env.ESSL_RELAY_SECRET || env.ESSL_RELAY_SECRET.length < 32 || !env.DEVICE_RATE_LIMITER
    || (strict && !env.DEVICE_NETWORK_ALLOWLIST)) return text("Relay unavailable", 503);
  if (strict && !deviceNetworkAllowed(env.DEVICE_NETWORK_ALLOWLIST, serial, request.headers.get("cf-connecting-ip"))) {
    return text("Forbidden", 403);
  }
  // Same-zone Worker subrequests can rewrite x-real-ip/CF-Connecting-IP. Devices call directly.
  if (request.headers.has("cf-worker")) return text("Forbidden", 403);
  try {
    if (!(await env.DEVICE_RATE_LIMITER.limit({ key: serial })).success) return text("Too Many Requests", 429);
  } catch { return text("Relay unavailable", 503); }

  // Who may talk to the app is decided by the registry, not by the device's address. A serial no gym has
  // is recorded for the platform admin (the app does that when asked) and gets a bare "OK": no desk is
  // created for it, nothing is forwarded, nothing it sends is kept.
  try {
    if (env.REGISTRY_CHECK !== "off" && !await serialIsLinked(env, serial, fetchImpl)) return text("OK");
  } catch (error) {
    return error instanceof RegistryBusy ? text("Too Many Requests", 429) : text("Upstream unavailable", 503);
  }

  if (isBioDataUpload(request.method, endpoint, url.searchParams.get("type"))) {
    try { return await bioDataUpload(request, url, env, fetchImpl, desk, serial); }
    catch (error) { return text("Invalid upload", error instanceof AdmsBodyError ? error.status : 503); }
  }

  const k90 = k90RelayFor(env, serial, request.headers.get("cf-connecting-ip"), fetchImpl);
  const kind = classifyAdmsRequest(request.method, endpoint, admsTable(url.searchParams), url.searchParams.get("type"));
  let k90Body: string | undefined;
  if (k90 && request.method === "POST" && (endpoint === "devicecmd" || endpoint === "cdata" || endpoint === "fdata" || endpoint === "querydata")) {
    try {
      const raw = await readAdmsBody(request);
      k90Body = endpoint === "devicecmd" ? await k90.results(raw) : await k90.capture(raw);
      if (endpoint === "devicecmd" && !k90Body) return text("OK");
    } catch (error) {
      return text("Invalid upload", error instanceof AdmsBodyError ? error.status : 503);
    }
  }
  if (kind === "biometric-upload") return text("OK");

  // Anything but a check-in proves the device is there (a check-in tells the desk by itself).
  if (desk && endpoint !== "getrequest") touchDesk(desk, serial, ctx);

  // An access-control (AC Push) device registers and asks for its session options at the start of
  // every session. Both answers depend on the serial alone, so the front desk gives them itself
  // and they never cost an app invocation. With the desk off they are forwarded like anything else.
  if (desk && (kind === "registry" || kind === "session-options")) {
    return text(admsReply(kind, serial, "", pollDelaySeconds(env), env.TRANS_TABLES));
  }

  // An AC Push device pings every few seconds while it is online (about 20 a minute, measured
  // 2026-10-28). The app only ever answers "OK" and records nothing, so forwarding them was most of
  // the app's invocations. Being online is already proven by the once-a-minute check-in heartbeat.
  if (desk && kind === "ping") return text("OK");

  // A routine check-in with nothing waiting is answered here. If the desk cannot be reached
  // the check-in is forwarded as usual: it must never be the reason a command is missed.
  let polled: { version: number } | null = null;
  if (desk && endpoint === "getrequest" && request.method === "GET") {
    try {
      const decision = await desk.poll(serial, holdMillis(env));
      // A face the device just captured is given back first, before anything else is decided.
      if (decision.handback) {
        // Re-check the exact attempt after the memory hold: archive/unlink/cancellation may have happened.
        const id = /^C:(\d+):/.exec(decision.handback)?.[1];
        if (!id || !isRelayCommandId(Number(id))) return text("OK");
        const checkUrl = new URL(`${env.UPSTREAM_ORIGIN.replace(/\/+$/, "")}/iclock/getrequest`);
        checkUrl.searchParams.set("SN", serial);
        checkUrl.searchParams.set("mfd_handback_check", id);
        const headers = await signRelayRequest(checkUrl.href, "GET", "", env.ESSL_RELAY_SECRET);
        if (env.VERCEL_PROTECTION_BYPASS) headers["x-vercel-protection-bypass"] = env.VERCEL_PROTECTION_BYPASS;
        const allowed = await fetchImpl(checkUrl.href, { headers, redirect: "manual", signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
        if (allowed.ok && allowed.headers.get("x-essl-handback-command") === id) return text(decision.handback);
        return text("OK");
      }
      if (!decision.forward) return text(await k90?.command() || "OK");
      polled = { version: decision.version };
    } catch {
      polled = null;
    }
  }

  let body: string | undefined;
  try { body = request.method === "POST" ? (k90Body ?? await readAdmsBody(request)) : undefined; }
  catch (error) { return text("Invalid upload", error instanceof AdmsBodyError ? error.status : 503); }
  // A user-table row the device pushed: its card number and password never leave the relay.
  if (body !== undefined && admsTable(url.searchParams) === "USER") body = withoutUserSecrets(body);

  // Installation results, including relay IDs, go to the app's tracked attempt.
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
  Object.assign(headers, await signRelayRequest(`${origin}${url.pathname}${url.search}`, request.method, body ?? "", env.ESSL_RELAY_SECRET));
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
  // Only after the owning environment accepted it, so a device resending after a failure is not mirrored twice.
  const mirror = mirrorTarget(env);
  if (mirror) {
    const copy: Record<string, string> = { "x-essl-relay": "1" };
    for (const name of ["content-type", "user-agent", "x-forwarded-for"]) if (headers[name]) copy[name] = headers[name];
    const sent = sendMirror(mirror, fetchImpl, request.method, url.pathname, url.search, body, copy);
    if (ctx) ctx.waitUntil(sent);
  }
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
  if (k90 && request.method === "GET" && endpoint === "getrequest" && reply.trim() === "OK") {
    const backupCommand = await k90.command();
    if (backupCommand) return text(backupCommand, upstream.status);
  }
  return text(reply, upstream.status);
}

// Browsers and terminals both reach this edge directly. No client-supplied
// address participates in network approval.
export async function k90NetworkProof(request: Request, env: Env, fetchImpl: typeof fetch = fetch) {
  const origin = request.headers.get("origin");
  const peer = request.headers.get("cf-connecting-ip");
  if (request.method !== "POST" || new URL(request.url).protocol !== "https:" ||
      !origin || origin !== env.UPSTREAM_ORIGIN.replace(/\/+$/, "") || !peer || request.headers.has("cf-worker")) return text("Forbidden", 403);
  const headers = { "access-control-allow-origin": origin, "cache-control": "no-store", vary: "Origin" };
  try {
    if (!env.DEVICE_RATE_LIMITER || !(await env.DEVICE_RATE_LIMITER.limit({ key: "network-proof:" + peer })).success) {
      return new Response(null, { status: 429, headers });
    }
    const params = new URLSearchParams(await readAdmsBody(request));
    const challenge = params.get("challenge") ?? "";
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(challenge)) return new Response(null, { status: 400, headers });
    const relay = k90RelayFor(env, params.get("serial") ?? "", peer, fetchImpl);
    const proof = await relay?.networkProof(challenge);
    return proof ? Response.json({ proof }, { headers }) : new Response(null, { status: 409, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}

const worker = {
  fetch(request: Request, env: Env, ctx?: { waitUntil(promise: Promise<unknown>): void }) {
    if (new URL(request.url).pathname === "/_desk/signal") return signal(request, env);
    if (new URL(request.url).pathname === "/_k90/network-proof") return k90NetworkProof(request, env);
    return relay(request, env, fetch, deskFor(env), ctx);
  },
};

export default worker;
