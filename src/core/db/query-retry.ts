import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "./server-client";
import { isTransientDbError } from "./retryable-error";
import { JWT_SKEW_RETRY_DELAYS_MS, delay } from "./clock-skew";
import type { Database } from "./database.types";

/**
 * Retries a Server Component's data load when — and only when — it fails
 * for a transient reason (see `isTransientDbError`): clock skew, a dropped
 * connection during a cold start, or any other condition Postgres/PostgREST
 * itself marks as safe to retry. A genuine failure (bad input, no
 * permission, an expired session, a missing table) is rethrown on the
 * first attempt exactly as it was before this existed — this never
 * converts a real error into a silent retry loop.
 *
 * This is the fix for the intermittent "Something went wrong" screen that
 * showed up on `dashboard/layout.tsx` (which runs for *every* dashboard
 * page — see its own two call sites) and on individual pages' own
 * `Promise.all([...])` data loads: previously, any one of those queries
 * hitting a transient condition threw a plain `Error`, and since several of
 * them run inside the *layout* rather than a page, that throw escaped past
 * `dashboard/error.tsx` (which cannot catch its own parent layout — see
 * Next's own docs on error.js) all the way to the root `app/error.tsx`.
 *
 * `loader` is called again against a *fresh* client on retry, never the
 * same one — re-issuing the identical query through the same client would
 * be served from Next's per-render fetch memoization, replaying the very
 * failure being retried (see `server-client.ts`'s own comment on
 * `bustRequestMemoization`, and the "Billing/dashboard crash fixes" note in
 * CLAUDE.md — this is the second place that exact trap mattered).
 *
 * `label` is only for the console line a retry (or an exhausted retry)
 * leaves behind — Vercel's runtime error groups are the only place these
 * are aggregated on the Hobby plan, so a bare "Failed to load members"
 * with no route/context is hard to act on later.
 */
export async function withTransientRetry<T>(
  supabase: SupabaseClient<Database>,
  loader: (client: SupabaseClient<Database>) => Promise<T>,
  label: string,
): Promise<T> {
  let lastError: unknown;
  try {
    return await loader(supabase);
  } catch (err) {
    lastError = err;
  }

  for (const wait of JWT_SKEW_RETRY_DELAYS_MS) {
    if (!isTransientDbError(errorInfo(lastError))) throw lastError;
    console.warn(`[transient-retry] ${label}: retrying after a transient error —`, messageOf(lastError));
    await delay(wait);
    try {
      const freshClient = await createClient({ bustRequestMemoization: true });
      return await loader(freshClient);
    } catch (retryErr) {
      lastError = retryErr;
    }
  }

  console.error(`[transient-retry] ${label}: still failing after retries —`, messageOf(lastError));
  throw lastError;
}

/**
 * The mutation-side counterpart to `withTransientRetry`. A Supabase
 * insert/update/delete never throws for an ordinary database error — it
 * resolves to `{ data, error }` — so there is nothing to `catch`, and no
 * risk of Next's per-render `fetch` memoization silently replaying an old
 * failure (that only applies to GETs; see `server-client.ts`'s own comment).
 * A fresh client is therefore unnecessary here, unlike the read-side retry.
 *
 * Without this, a single transient blip on a write — the same class of
 * "JWT issued at future" / cold-start hiccup documented in
 * `retryable-error.ts`, just landing on the INSERT instead of a read —
 * surfaced immediately as a user-facing failure (or, worse, as an uncaught
 * throw from a caller that didn't check `.error`), even though the very next
 * attempt would have gone through. Reported symptom this fixes: "I added a
 * lead and it said it failed / the page reloaded, but it worked the second
 * time" — the first attempt hit exactly this kind of blip with nothing to
 * retry it.
 */
export async function retryTransientWrite<T extends { error: { code?: string | null; message?: string | null } | null }>(
  // `PromiseLike`, not `Promise` — a Supabase query builder (what every
  // call site here passes: `() => supabase.from(...).update(...)...`) is
  // thenable but doesn't implement the full `Promise` interface
  // (`.catch`/`.finally`), so typing this as `() => Promise<T>` would
  // reject exactly the calls this function exists for.
  attempt: () => PromiseLike<T>,
  label: string,
): Promise<T> {
  let result = await attempt();
  for (const wait of JWT_SKEW_RETRY_DELAYS_MS) {
    if (!isTransientDbError(result.error)) return result;
    console.warn(`[transient-retry] ${label}: retrying a write after a transient error —`, result.error?.message);
    await delay(wait);
    result = await attempt();
  }
  if (isTransientDbError(result.error)) {
    console.error(`[transient-retry] ${label}: write still failing after retries —`, result.error?.message);
  }
  return result;
}

function errorInfo(err: unknown): { code?: string | null; message?: string | null } {
  if (err && typeof err === "object") {
    const code = "code" in err && typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code
      : null;
    const message = "message" in err ? String((err as { message?: unknown }).message ?? "") : null;
    return { code, message };
  }
  return {};
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
