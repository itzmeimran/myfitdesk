import "server-only";
import { headers } from "next/headers";
import { PERF_REQUEST_ID_HEADER, PERF_ROUTE_HEADER } from "./headers";
import type { PerfContext } from "./types";

/**
 * Resolves which page request a Supabase call belongs to.
 *
 * There is no AsyncLocalStorage here on purpose. Next's App Router gives no
 * hook that wraps an RSC render, so nothing in this app could reliably
 * *enter* an ALS scope covering a page's queries. What it does give is
 * `NextResponse.next({ request: { headers } })` in proxy.ts, whose headers
 * are visible to `headers()` throughout the render of that request — so the
 * request id is carried in-band instead, which needs no scope to be entered
 * and works identically for Server Components, Server Actions and Route
 * Handlers.
 *
 * Returns nulls rather than throwing when there is no request scope at all
 * (a script, a cron job, a webhook running outside the matcher).
 */
export async function readPerfContextFromHeaders(): Promise<PerfContext> {
  try {
    const store = await headers();
    return {
      requestId: store.get(PERF_REQUEST_ID_HEADER),
      route: store.get(PERF_ROUTE_HEADER),
    };
  } catch {
    return { requestId: null, route: null };
  }
}
