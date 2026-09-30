/**
 * Pure helpers for the API request monitor (api-monitor.ts). No imports from
 * Next or Supabase, so scripts/test-api-monitor.mjs can exercise every branch
 * that decides what gets recorded — and, more importantly, what does not.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** `req_` + the first 12 hex chars of the request UUID — the id shown in the
 * admin panel and returned to callers in the `x-request-id` header. The full
 * UUID is what joins to query_perf_events. */
export function formatRequestId(uuid: string): string {
  return `req_${uuid.replace(/-/g, "").slice(0, 12)}`;
}

export type ApiEnvironment = "production" | "preview" | "development";

export function resolveEnvironment(vercelEnv: string | undefined, nodeEnv: string | undefined): ApiEnvironment {
  if (vercelEnv === "production" || vercelEnv === "preview" || vercelEnv === "development") return vercelEnv;
  return nodeEnv === "production" ? "production" : "development";
}

/**
 * The concrete path with each dynamic value swapped for its `[name]`, so
 * `/api/webhooks/payments/razorpay/8f1c…` is recorded as
 * `/api/webhooks/payments/[provider]/[organizationId]`. Grouping by pattern
 * keeps the endpoint table small AND keeps ids out of the telemetry.
 */
export function routePattern(pathname: string, params: Record<string, string | string[] | undefined> | undefined): string {
  let out = pathname;
  if (params) {
    for (const [key, raw] of Object.entries(params)) {
      if (raw === undefined) continue;
      const value = Array.isArray(raw) ? raw.join("/") : raw;
      if (!value) continue;
      // Segment-boundary replace only, so a value can never clobber part of
      // a longer literal segment.
      const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`(^|/)(?:${escaped}|${encodeURIComponent(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?=/|$)`), `$1[${key}]`);
    }
  }
  return out.length > 200 ? out.slice(0, 200) : out;
}

/**
 * Strips anything that could plausibly be a secret or personal value from an
 * error message before it is stored: JWTs, bearer tokens, key=value
 * credentials, emails, long numbers (phones, OTPs, card numbers), and long
 * opaque strings. Deliberately aggressive — an error message in a telemetry
 * table is for spotting *which* error, not for reading its payload.
 */
export function scrubMessage(message: string | null | undefined): string | null {
  if (!message) return null;
  const cleaned = message
    .replace(/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, "[jwt]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sb_secret|sb_publishable|rzp_(?:live|test)|sk|pk)_[A-Za-z0-9_]{6,}/g, "[key]")
    .replace(/\b(password|passwd|secret|token|api[_-]?key|authorization|cookie|otp|code)\s*[=:]\s*\S+/gi, "$1=[redacted]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "[number]")
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, "[opaque]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 300 ? `${cleaned.slice(0, 297)}...` : cleaned || null;
}

export function classifyError(status: number, thrown: unknown): { type: string | null; message: string | null } {
  if (thrown !== undefined) {
    const name = thrown instanceof Error && thrown.name ? thrown.name : "ThrownValue";
    const message = thrown instanceof Error ? thrown.message : typeof thrown === "string" ? thrown : null;
    return { type: name.slice(0, 80), message: scrubMessage(message) };
  }
  if (status >= 500) return { type: "http_5xx", message: null };
  if (status >= 400) return { type: "http_4xx", message: null };
  return { type: null, message: null };
}
