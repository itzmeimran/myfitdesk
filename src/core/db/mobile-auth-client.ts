import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/core/config/public";
import type { Database } from "./database.types";

/** Per-request, public-key auth client. No cookies, admin key or persisted tokens. */
export function createMobileAuthClient() {
  return createClient<Database>(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}
