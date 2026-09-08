import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

/**
 * The one shape every avatar storage backend has to implement. The
 * Supabase-Storage provider needs the caller's RLS-scoped client (its
 * authorization comes from Postgres RLS storage policies keyed on that
 * session — see migration 0015); the R2 provider ignores it entirely, since
 * R2 has no RLS and authorization instead comes from the Server Action
 * having already checked `ctx.organization.id`/`ctx.role` before ever
 * calling in here (see CLAUDE.md's avatar-storage-abstraction note). Taking
 * the client as a parameter on every method — rather than only where it's
 * used — is what lets `src/core/storage/avatar-storage.ts` call either
 * provider identically without knowing which one is active.
 */
export type AvatarStorageProvider = {
  upload(
    supabase: SupabaseClient<Database>,
    key: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<void>;
  remove(supabase: SupabaseClient<Database>, key: string): Promise<void>;
  /** Returns a URL the browser can load directly — a stable public URL for
   * the Supabase provider, a short-lived presigned URL for R2. Callers must
   * treat the result as non-cacheable and re-resolve it on every render. */
  getDisplayUrl(supabase: SupabaseClient<Database>, key: string): Promise<string>;
};
