import "server-only";
import { createServiceClient } from "@/core/db/service-client";

/**
 * Shared-state rate limiter, keyed however the caller likes (e.g.
 * per-organization, so one tenant can't burn through another's quota).
 * Used by WhatsApp send/connect, email sending and the test email, the
 * payment-gateway connect/send-link/checkout actions, platform billing, and
 * — the one that matters most — the unauthenticated /forgot-password and
 * signup-resend endpoints.
 *
 * This was an in-memory `Map` until the pre-launch audit (finding H-2). That
 * is correct for a single long-lived process and useless on Vercel, where
 * requests fan out across serverless instances that are recycled constantly:
 * every cold instance started an empty bucket, so the real limit was
 * `limit x (number of live instances)` and reset continuously. The comment in
 * the old file even said so — it was written when the app was deployed
 * nowhere, and the deployment changed without it.
 *
 * Counting now happens in Postgres (`consume_rate_limit`, migration 0039) in
 * a single atomic upsert, so concurrent requests on different instances
 * cannot both read a stale count and both decide they are under the limit.
 *
 * It goes through the **service client** on purpose. The key is
 * caller-supplied, so if `authenticated` could call the RPC directly it could
 * exhaust another organization's bucket by guessing an id; the function is
 * granted to `service_role` only (migration 0040). `core/` is outside the
 * ESLint boundary that stops `features/**` importing the service client,
 * which is what lets this file hold that responsibility on their behalf.
 */

/** Per-process fallback, used only when Postgres can't answer. Not the
 * primary mechanism — see `degradedAllow` below for why it exists. */
const localBuckets = new Map<string, { count: number; resetAt: number }>();

function localCheck(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = localBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    localBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/**
 * Returns true when the call may proceed, false when the caller is over
 * their limit for this window.
 *
 * **This is async now.** Every call site must `await` it — a forgotten
 * `await` yields a Promise, which is truthy, and would silently disable the
 * limit at that site. TypeScript catches this wherever the result is used in
 * a boolean position (`if (!checkRateLimit(...))` becomes a type error on the
 * Promise), which is how all eleven existing call sites were found.
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("consume_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_ms: windowMs,
    });

    if (error) throw new Error(error.message);
    if (typeof data !== "boolean") throw new Error("consume_rate_limit returned a non-boolean");

    return data;
  } catch (err) {
    // Postgres is unreachable, or migration 0039 hasn't been applied on this
    // deployment. Falling back to the per-process counter is weaker than the
    // shared one but strictly stronger than nothing — and crucially it is
    // still *a* limit, so this is not a bypass.
    //
    // It deliberately does not fail closed: the endpoints behind this include
    // password reset and transactional email, and refusing those outright
    // because a counter table is unavailable turns a limiter outage into an
    // account-lockout outage.
    console.error(
      `rate-limit: falling back to in-process counting for "${key}" — ${
        err instanceof Error ? err.message : "unknown error"
      }`,
    );
    return localCheck(key, limit, windowMs);
  }
}
