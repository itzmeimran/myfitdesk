import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { publicEnv } from "@/core/config/public";
import { createInstrumentedFetch } from "@/core/perf/instrumented-fetch";
import { readPerfContextFromHeaders } from "@/core/perf/server-context";
import { ensureServerPerfSinks } from "@/core/perf/setup-server";
import type { Database } from "./database.types";

/**
 * RLS applies — uses the signed-in user's session, not the secret key.
 * The default client for Server Components, Server Actions, and Route Handlers.
 */
export async function createClient(options?: { bustRequestMemoization?: boolean }) {
  ensureServerPerfSinks();
  const cookieStore = await cookies();

  // Times every call this client makes and tags it with the request it
  // belongs to — see src/core/perf. This is the client almost the whole app
  // reads through, so it is where the measurement matters.
  const instrumented = createInstrumentedFetch({
    client: "server",
    getContext: readPerfContextFromHeaders,
  });

  // Next memoizes GET fetches with the same URL and options for the whole
  // of a single render pass. That is normally a win — a layout and a page
  // issuing the same query cost one round trip — but it silently defeats a
  // caller that means to re-issue a query it just made: the second call is
  // handed the first one's response, error and all, without touching the
  // network.
  //
  // `getSessionContext`'s clock-skew retry is exactly that caller, and this
  // is not theoretical: end-to-end testing showed all three of its attempts
  // returning one injected failure that the database only ever served once.
  // Passing an AbortController signal is Next's own documented opt-out
  // (node_modules/next/dist/docs .../functions/fetch.md, "Memoization").
  const fetchImpl: typeof instrumented = options?.bustRequestMemoization
    ? (input, init) =>
        instrumented(input, { ...init, signal: init?.signal ?? new AbortController().signal })
    : instrumented;

  return createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: {
        fetch: fetchImpl,
      },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Called from a Server Component that can't set cookies — middleware
            // refreshes the session on the next request instead.
          }
        },
      },
    },
  );
}
