import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isR2Configured, resolveR2RolloutMode, resolveStorageProvider } from "./r2-client";
import { supabaseGymLogoProvider } from "./providers/supabase-gym-logo-provider";
import { r2GymLogoProvider, isLegacyGymLogoPublicUrlConfigured } from "./providers/r2-gym-logo-provider";
import { routedWrite, routedRemove, uploadToR2Target, removeFromR2Target } from "./r2-router";
import { buildPublicR2Url } from "./r2-object-key";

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
 * "auto" (the default) still requires R2_LEGACY_PUBLIC_URL_BASE on top of
 * the four core legacy R2 vars `isR2Configured()` checks — a logo needs a
 * durable public URL, which the legacy R2 provider can't produce without it
 * (see providers/r2-gym-logo-provider.ts) — so a deployment with R2 set up
 * for avatars but no legacy public bucket/custom domain yet correctly keeps
 * writing logos to Supabase instead of failing every upload.
 *
 * ---------------------------------------------------------------------
 * R2 storage migration (see CLAUDE.md's "R2 storage migration" note): once
 * the legacy-vs-Supabase choice above lands on R2, every write/read ALSO
 * passes through `resolveR2RolloutMode()` (r2-client.ts). In "legacy" mode
 * — the default, and all of production today — nothing here changes at
 * all: every gym logo write/read still goes through `r2GymLogoProvider`
 * exactly as before this migration, and `targetWrite`/`targetRead` below
 * are never even called. "mirror"/"prefer-target" additionally write to
 * the new myfitdesk-public bucket (best-effort, logged on failure, never
 * blocking); "prefer-target" also prefers reading the new bucket once the
 * mirrored write there actually succeeded. "target" writes ONLY the new
 * bucket and returns a CDN URL built by `buildPublicR2Url`.
 * ---------------------------------------------------------------------
 */
function isR2ActiveForLogos(): boolean {
  // A gym logo needs a durable public URL, which the legacy R2 provider
  // cannot produce at all without R2_LEGACY_PUBLIC_URL_BASE (see
  // providers/r2-gym-logo-provider.ts) — so this deliberately overrides even
  // an explicit AVATAR_STORAGE_PROVIDER=r2 (which resolveStorageProvider
  // otherwise always honors, for member avatars/ID cards, which don't need
  // this var). Without that override, a deployment that turned R2 on for
  // avatars but hasn't set up the legacy public bucket/custom domain yet
  // would have every gym-logo upload hard-fail with "R2_LEGACY_PUBLIC_URL_
  // BASE isn't set" instead of the graceful Supabase fallback this module's
  // own doc comment already promises.
  if (!isLegacyGymLogoPublicUrlConfigured()) return false;
  return resolveStorageProvider(isR2Configured()) === "r2";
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
  if (!isR2ActiveForLogos()) {
    try {
      const url = await supabaseGymLogoProvider.upload(supabase, key, buffer, contentType);
      return { url, error: null };
    } catch (err) {
      return { url: null, error: err instanceof Error ? err.message : "Couldn't upload this logo." };
    }
  }

  const mode = resolveR2RolloutMode();
  let legacyUrl: string | null = null;
  const { error, mirrorError } = await routedWrite(mode, key, buffer, contentType, {
    legacyWrite: async (k, b, ct) => {
      try {
        legacyUrl = await r2GymLogoProvider.upload(supabase, k, b, ct);
        return { error: null };
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Couldn't upload this logo." };
      }
    },
    targetWrite: async (k, b, ct) => {
      try {
        await uploadToR2Target("public", k, b, ct);
        return { error: null };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : "Couldn't mirror this logo to the public bucket.",
        };
      }
    },
  });

  if (mirrorError) {
    console.error(
      `gym-logo-storage: mirrored write to the public R2 bucket failed for ${key}: ${mirrorError}`,
    );
  }
  if (error) return { url: null, error };

  // Read preference: "target" mode always serves the new bucket's CDN URL;
  // "prefer-target" does too, but only once the mirrored write above
  // actually landed there — otherwise it falls back to the legacy URl,
  // matching the same "not there yet -> fall back" rule reads use.
  // "mirror" and "legacy" both keep the legacy URL, since mirror mode's
  // reads stay on the legacy bucket by design.
  const preferTarget = mode === "target" || (mode === "prefer-target" && !mirrorError);
  const url = preferTarget ? buildPublicR2Url(key) : legacyUrl;
  return { url, error: null };
}

/** Best-effort delete, same convention as deleteMemberAvatarObject — an
 * orphaned storage object is a log line, never a user-facing error. */
export async function deleteGymLogoObject(
  supabase: SupabaseClient<Database>,
  key: string,
): Promise<void> {
  if (!isR2ActiveForLogos()) {
    try {
      await supabaseGymLogoProvider.remove(supabase, key);
    } catch (err) {
      console.error(
        `gym-logo-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return;
  }

  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedRemove(mode, key, {
    legacyRemove: (k) => r2GymLogoProvider.remove(supabase, k),
    targetRemove: (k) => removeFromR2Target("public", k),
  });
  if (error) {
    console.error(`gym-logo-storage: couldn't remove ${key}: ${error}`);
  }
  if (mirrorError) {
    console.error(
      `gym-logo-storage: mirrored delete on the public R2 bucket failed for ${key}: ${mirrorError}`,
    );
  }
}
