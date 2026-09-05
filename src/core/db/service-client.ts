import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/core/config/server";
import { createInstrumentedFetch } from "@/core/perf/instrumented-fetch";
import { readPerfContextFromHeaders } from "@/core/perf/server-context";
import { ensureServerPerfSinks } from "@/core/perf/setup-server";
import type { Database } from "./database.types";

/**
 * Bypasses RLS entirely. Permitted ONLY in: webhook handlers, admin scripts
 * (e.g. seeding the one demo user), and the signup RPC path.
 *
 * If a human's permissions should govern the operation, do not use this
 * client — use src/core/db/server-client.ts instead. This file is blocked
 * by eslint-plugin-boundaries from being imported by `features/**` or any
 * `'use client'` module (see eslint.config.mjs).
 */
export function createServiceClient() {
  ensureServerPerfSinks();

  return createSupabaseClient<Database>(serverEnv.SUPABASE_URL, serverEnv.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      // Times every call this client makes — see src/core/perf. Webhooks
      // and cron ticks run outside a request scope, so those spans carry no
      // request id; readPerfContextFromHeaders returns nulls rather than
      // throwing in that case.
      fetch: createInstrumentedFetch({
        client: "service",
        getContext: readPerfContextFromHeaders,
      }),
    },
  });
}
