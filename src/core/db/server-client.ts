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
export async function createClient() {
  ensureServerPerfSinks();
  const cookieStore = await cookies();

  return createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: {
        // Times every call this client makes and tags it with the request
        // it belongs to — see src/core/perf. This is the client almost the
        // whole app reads through, so it is where the measurement matters.
        fetch: createInstrumentedFetch({
          client: "server",
          getContext: readPerfContextFromHeaders,
        }),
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
