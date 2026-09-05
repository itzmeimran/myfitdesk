import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "@/core/config/public";
import { createInstrumentedFetch } from "@/core/perf/instrumented-fetch";
import { ensureBrowserPerfSinks } from "@/core/perf/setup-browser";
import type { Database } from "./database.types";

/** RLS applies. The only client permitted in 'use client' components. */
export function createClient() {
  ensureBrowserPerfSinks();

  return createBrowserClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      global: {
        // Times every call this client makes — see src/core/perf. There is
        // no request id in the browser, so spans are grouped by the page
        // that was open when they were issued.
        fetch: createInstrumentedFetch({
          client: "browser",
          getContext: () => ({
            requestId: null,
            route: typeof window === "undefined" ? null : window.location.pathname,
          }),
        }),
      },
    },
  );
}
