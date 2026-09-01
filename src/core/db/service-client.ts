import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/core/config/server";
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
  return createSupabaseClient<Database>(serverEnv.SUPABASE_URL, serverEnv.SUPABASE_SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
