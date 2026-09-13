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
