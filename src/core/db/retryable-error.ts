import { isJwtClockSkewError } from "./clock-skew";

/**
 * Substrings that show up in a Supabase/PostgREST error's own `message`
 * when the request never actually reached — or was answered by — the
 * database, versus being answered *and refused* (bad input, no
 * permission, a genuinely expired session).
 *
 * Where these come from, so the list isn't a guess:
 *  - postgrest-js catches a raw `fetch` rejection (DNS blip, a connection
 *    reset, a cold Lambda's first connection to Supabase's pooler timing
 *    out) and reports it as `{ code: "", message: "<Error name>:
 *    <message>" }` — no SQLSTATE, because there was no SQL. The name is
 *    always present (`TypeError`, `FetchError`, `AbortError`, ...), so
 *    matching on the *name* half of that string is what these patterns do.
 *  - auth-js's own `AuthRetryableFetchError` — the class it deliberately
 *    names for a network-layer auth-server call (see
 *    `isAuthRetryableFetchError`, used directly where the raw error object
 *    is still in hand; matched here by name too, for the cases where only
 *    the message text survives a wrapping `throw new Error(...)`).
 *  - A handful of Postgres's own "the server just isn't ready" messages,
 *    for the same SQLSTATE classes matched by code below, in case only the
 *    message text made it through a wrapper.
 *
 * `AbortError` is deliberately NOT in this list — postgrest-js's own
 * comment on this is "never retry aborted requests": an abort means the
 * caller cancelled on purpose (a superseded navigation, a closed tab), not
 * that anything failed.
 */
const TRANSIENT_MESSAGE_PATTERNS = [
  "fetch failed",
  "fetcherror",
  "authretryablefetcherror",
  "econnreset",
  "econnrefused",
  "etimedout",
  "eai_again",
  "enotfound",
  "socket hang up",
  "other side closed",
  "network error",
  "networkerror",
  "terminated", // undici's own name for a connection dropped mid-request
  "the database system is starting up",
  "the database system is shutting down",
  "too many connections",
  "connection terminated unexpectedly",
  "connection reset",
] as const;

/**
 * True when a Supabase/PostgREST/Postgres error represents a transient
 * condition — safe, and worth, retrying once the moment has passed —
 * rather than a genuine rejection of the request itself.
 *
 * This is the generalisation of `isJwtClockSkewError` (still checked first,
 * and still the most common real case on this project): clock skew is one
 * specific *reason* a request can fail transiently, not the only one. A
 * cold serverless instance's first connection to Supabase, or a momentary
 * network blip, produces the same "the session is fine, the request just
 * didn't land" shape and deserves the same treatment.
 *
 * Deliberately narrow in the other direction too: a real SQLSTATE for bad
 * input, a missing table/column/function (handled separately — see
 * `missing-table.ts`, which degrades instead of retrying), an RLS refusal,
 * or an expired/invalid JWT are never matched here, so those still surface
 * (or redirect) exactly as before this existed.
 */
export function isTransientDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false;
  if (isJwtClockSkewError(error)) return true;

  const code = error.code ?? "";
  // Postgres's own "try again" SQLSTATE classes: 08 (connection_exception),
  // 53 (insufficient_resources — e.g. too many connections), and 57P03
  // (cannot_connect_now — the database is still starting up/recovering).
  if (code.startsWith("08") || code.startsWith("53") || code === "57P03") return true;

  const message = (error.message ?? "").toLowerCase();
  if (!message) return false;
  return TRANSIENT_MESSAGE_PATTERNS.some((pattern) => message.includes(pattern));
}
