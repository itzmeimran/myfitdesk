import { admsEndpoint, classifyAdmsRequest } from "../../../src/features/smart-access/adms-protocol";

/**
 * eSSL ADMS relay (Cloudflare Worker, served at push.myfitdesk.app).
 *
 * eSSL devices push over plain HTTP on port 80 only (tested 2026-10-21: no
 * HTTPS attempt, no port setting once a domain is used). Vercel answers plain
 * HTTP with a redirect to HTTPS, which the devices don't follow, so their
 * requests never reach the app. This Worker takes the device's plain HTTP
 * request and forwards it unchanged over HTTPS to the app's /iclock receiver,
 * then hands the reply back.
 *
 * It stores nothing and makes no decisions about attendance. It does three
 * things on its own:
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
};

const MAX_BODY_BYTES = 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;
const SERIAL_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function text(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function relay(request: Request, env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  const endpoint = admsEndpoint(url.pathname);
  if (endpoint === null) return text("Not Found", 404);
  if (request.method !== "GET" && request.method !== "POST") return text("Method Not Allowed", 405);

  const serial = url.searchParams.get("SN") ?? url.searchParams.get("sn") ?? "";
  if (!SERIAL_PATTERN.test(serial)) return text("Bad Request", 400);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  const table = url.searchParams.get("table");
  if (classifyAdmsRequest(request.method, endpoint, table) === "biometric-upload") return text("OK");

  const body = request.method === "POST" ? await request.text() : undefined;
  if (body !== undefined && body.length > MAX_BODY_BYTES) return text("Payload Too Large", 413);

  const headers: Record<string, string> = { "x-essl-relay": "1" };
  const contentType = request.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;
  const userAgent = request.headers.get("user-agent");
  if (userAgent) headers["user-agent"] = userAgent;
  const clientIp = request.headers.get("cf-connecting-ip");
  if (clientIp) headers["x-forwarded-for"] = clientIp;
  if (env.VERCEL_PROTECTION_BYPASS) headers["x-vercel-protection-bypass"] = env.VERCEL_PROTECTION_BYPASS;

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
  return text(await upstream.text(), upstream.status);
}

const worker = {
  fetch(request: Request, env: Env) {
    return relay(request, env);
  },
};

export default worker;
