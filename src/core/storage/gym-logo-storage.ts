import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { serverEnv } from "@/core/config/server";
import { isR2Configured, resolveStorageProvider } from "./r2-client";
import { supabaseGymLogoProvider } from "./providers/supabase-gym-logo-provider";
import { r2GymLogoProvider } from "./providers/r2-gym-logo-provider";
import type { GymLogoStorageProvider } from "./providers/gym-logo-provider";

/**
 * Storage-provider-independent gym-logo service — the gym-logo counterpart
 * of avatar-storage.ts, sharing the same `AVATAR_STORAGE_PROVIDER` switch
 * (one object-storage backend for the whole app, not a second independent
 * toggle) so flipping that one env var moves both member avatars and gym
 * logos to R2 together.
 *
 * Unlike member avatars, the URL this returns is meant to be persisted
 * (`organizations.logo_url`) and read directly everywhere the app already
 * reads it — see gym-logo-provider.ts's doc comment for why a presigned URL
 * would be wrong here. Existing `organizations.logo_url` values written by
 * the pre-R2 client-side Supabase upload keep working unchanged: they're
 * already a full Supabase public URL, and the Supabase provider still
 * produces the exact same kind of URL, just from the server now.
 *
 * "auto" (the default) still requires `R2_PUBLIC_URL_BASE` on top of the
 * four core R2 vars `isR2Configured()` checks — a logo needs a durable
 * public URL, which the R2 provider can't produce without it (see
 * gym-logo-provider.ts) — so a deployment with R2 set up for avatars but no
 * public bucket/custom domain yet correctly keeps writing logos to
 * Supabase instead of failing every upload.
 */
function activeProvider(): GymLogoStorageProvider {
  const r2Ready = isR2Configured() && Boolean(serverEnv.R2_PUBLIC_URL_BASE);
  return resolveStorageProvider(r2Ready) === "r2" ? r2GymLogoProvider : supabaseGymLogoProvider;
}

/** Deterministic per-org key, mirroring memberAvatarKey's own reasoning: a
 * replace is an atomic overwrite of the same key, so there's no unique
 * filename (and no orphaned-file cleanup) needed on an ordinary change. */
export function gymLogoKey(organizationId: string): string {
  return `${organizationId}/gym-logo.webp`;
}

export async function uploadGymLogoObject(
  supabase: SupabaseClient<Database>,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ url: string | null; error: string | null }> {
  try {
    const url = await activeProvider().upload(supabase, key, buffer, contentType);
    return { url, error: null };
  } catch (err) {
    return { url: null, error: err instanceof Error ? err.message : "Couldn't upload this logo." };
  }
}

/** Best-effort delete, same convention as deleteMemberAvatarObject — an
 * orphaned storage object is a log line, never a user-facing error. */
export async function deleteGymLogoObject(
  supabase: SupabaseClient<Database>,
  key: string,
): Promise<void> {
  try {
    await activeProvider().remove(supabase, key);
  } catch (err) {
    console.error(
      `gym-logo-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
