import "server-only";

const buckets = new Map<string, { count: number; resetAt: number }>();

/**
 * Best-effort in-memory rate limiter, keyed however the caller likes (e.g.
 * per-organization, so one tenant can't burn through another's quota).
 * Shared by every feature that needs one (WhatsApp sending/connect, email
 * sending) rather than each rolling its own. Fine for this app's current
 * single-instance deployment (see CLAUDE.md "deployed nowhere yet") —
 * revisit with a shared store (e.g. Redis) before running multiple server
 * instances, since counts reset per-process.
 */
export function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
