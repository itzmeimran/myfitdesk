/**
 * True when a PostgREST error means the access token was rejected purely on
 * *timing* — not because it is invalid, expired, or unauthorized.
 *
 * Supabase Auth mints the access token and PostgREST verifies it, but they
 * are separate services with separate clocks. A token minted moments
 * earlier (the proxy refreshes the session cookie on every request — see
 * src/proxy.ts) can therefore reach PostgREST with an `iat`/`nbf` a
 * fraction of a second ahead of *its* clock, and PostgREST rejects that
 * outright with "JWT issued at future" rather than allowing any skew
 * tolerance.
 *
 * This showed up in production as intermittent 500s on /dashboard,
 * /dashboard/members and /dashboard/billing ("Failed to load staff
 * membership: JWT issued at future", "Failed to load branches: ..."). The
 * session is genuinely valid — it is only early — so the right response is
 * to wait the skew out and retry, never to sign the user out.
 *
 * Deliberately narrow: an *expired* token is not matched here, because
 * retrying that would only fail again. Matching is on the message rather
 * than the code because PostgREST reports every JWT problem under the same
 * code, and only these specific messages are the transient ones.
 */
export function isJwtClockSkewError(error: { message?: string | null } | null | undefined): boolean {
  // Normalised to letters only, because the same condition is worded two
  // different ways depending on which layer rejects it: PostgREST's own
  // claim check reads "JWT issued at future", while the underlying jose
  // library surfaces "JWSError JWTNotYetValid" — spaced in one, camel-cased
  // in the other. Stripping the separators matches both without keeping a
  // list of exact strings in sync.
  const message = (error?.message ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return (
    message.includes("issuedatfuture") ||
    message.includes("notyetvalid") ||
    message.includes("usedbeforeissued")
  );
}

/**
 * How long to wait before each retry. Clock skew between two managed
 * services is sub-second in practice, so these are short and there are
 * only two — a request that is still failing after ~0.6s is not skew, and
 * should surface as the error it is rather than stalling the page further.
 */
export const JWT_SKEW_RETRY_DELAYS_MS = [150, 450] as const;

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
