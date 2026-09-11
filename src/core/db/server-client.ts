import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { currentBearerToken } from "@/core/auth/bearer-session";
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

  // A request from the Android app, run by src/app/api/mobile — it carries
  // the user's access token instead of cookies (core/auth/bearer-session.ts).
  const bearerToken = currentBearerToken();
  if (bearerToken) {
    return createBearerClient(bearerToken, fetchImpl);
  }

  const cookieStore = await cookies();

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

const BEARER_STORAGE_KEY = "sb-mobile-bearer-session";

/**
 * The same RLS-scoped client, authenticated by the mobile app's access token
 * instead of cookies. The token is presented to supabase-js as a stored
 * session, so everything written against the cookie client works unchanged:
 * `auth.getClaims()` in getSessionContext (still a local signature check),
 * `auth.getUser()` in a few actions, and the Authorization header PostgREST
 * sees. There is no refresh token — the app refreshes its own session, and an
 * expired token fails `getClaims()` exactly the way an expired cookie does.
 */
function createBearerClient(
  accessToken: string,
  fetchImpl: typeof fetch,
): ReturnType<typeof createServerClient<Database>> {
  const storage = new Map([[BEARER_STORAGE_KEY, JSON.stringify(sessionFromAccessToken(accessToken))]]);

  return createSupabaseClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: { fetch: fetchImpl },
      auth: {
        storageKey: BEARER_STORAGE_KEY,
        storage: {
          getItem: (key) => storage.get(key) ?? null,
          setItem: (key, value) => {
            storage.set(key, value);
          },
          removeItem: (key) => {
            storage.delete(key);
          },
        },
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}

/** Only the expiry is read here, and only so supabase-js can tell an expired
 * session from a live one. Nothing is trusted from it — the signature is
 * checked by `getClaims()`, and a malformed token simply fails that. */
function sessionFromAccessToken(accessToken: string) {
  let expiresAt = 0;
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8"));
    if (typeof payload?.exp === "number") expiresAt = payload.exp;
  } catch {
    // Left at 0: getClaims() rejects the token itself.
  }
  return {
    access_token: accessToken,
    refresh_token: "",
    token_type: "bearer",
    expires_at: expiresAt,
    expires_in: Math.max(0, expiresAt - Math.floor(Date.now() / 1000)),
    user: null,
  };
}
