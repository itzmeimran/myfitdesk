import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { resolveStorageProvider, resolveR2RolloutMode, isR2TargetConfigured } from "./r2-client";
import { supabaseAvatarProvider } from "./providers/supabase-avatar-provider";
import { r2AvatarProvider } from "./providers/r2-avatar-provider";
import type { AvatarStorageProvider } from "./providers/avatar-provider";
import {
  routedWrite,
  routedRemove,
  routedRead,
  uploadToR2Target,
  removeFromR2Target,
  existsInR2Target,
  signR2TargetGetUrl,
} from "./r2-router";

/** How long a target-bucket signed GET URL stays valid, once rollout mode
 * moves past "legacy" — matches r2-avatar-provider.ts's own legacy TTL.
 * Regenerated fresh on every server render; nothing in this app persists a
 * signed URL. */
const PRIVATE_SIGNED_URL_TTL_SECONDS = 300;

/**
 * Storage-provider-independent avatar service — the only module
 * `src/features/members/actions.ts` (or anything else in the app) should
 * ever import to touch a member's avatar. Nothing outside this file and
 * `providers/*` knows whether a photo lives in Supabase Storage or
 * Cloudflare R2.
 *
 * `resolveStorageProvider()` (see r2-client.ts) decides which provider
 * every *new* write goes to — R2 by default whenever it's configured,
 * Supabase Storage only as a fallback. It is NOT a per-record setting —
 * every existing member's avatar must already have been copied into R2
 * under the identical key first (see scripts/migrate-avatars-to-r2.mjs), or
 * that member's photo will 404 once R2 becomes active, since
 * getMemberAvatarUrl() always resolves a bare key through the *currently
 * active* provider. This is a deliberate simplification over a per-record
 * "which provider wrote this" column: the object key format is identical
 * across both providers (`{organization_id}/members/{member_id}.webp`), so
 * once migration is verified there is nothing left for a per-record flag
 * to distinguish.
 *
 * ---------------------------------------------------------------------
 * R2 storage migration (see CLAUDE.md's "R2 storage migration" note):
 * member avatars are classified "private" in the new architecture. In
 * "legacy" rollout mode — the default, and all of production today —
 * nothing here changes at all: once the Supabase-vs-R2 choice above lands
 * on R2, every write/read still goes through `r2AvatarProvider` against the
 * legacy bucket exactly as before this migration. "mirror"/"prefer-target"
 * additionally write to the new myfitdesk-private bucket (best-effort,
 * logged on failure, never blocking); "prefer-target" reads prefer the new
 * bucket once the object is confirmed to exist there, else fall back.
 * "target" reads/writes ONLY the new private bucket, always through a
 * short-lived presigned URL — same as the legacy path, just a different
 * bucket. The Supabase-vs-R2 switch above is untouched by any of this: a
 * deployment still on Supabase never even looks at the rollout mode.
 * ---------------------------------------------------------------------
 */
function activeProvider(): AvatarStorageProvider {
  return resolveStorageProvider() === "r2" ? r2AvatarProvider : supabaseAvatarProvider;
}

/**
 * The single canonical object key for a member's avatar — deterministic
 * and provider-independent, per the app's tenant/member architecture:
 * `organization_id` (the tenant) never changes for a member, unlike
 * `branch_id`, which can (see `transferMemberToBranch`,
 * src/features/members/actions.ts) — a key embedding branch_id would need
 * to be renamed on every branch transfer or the avatar would break. No
 * timestamp: since a replace is an atomic overwrite of the same key (see
 * both providers' `upload`), there is no need for a unique filename per
 * upload to avoid clobbering an in-flight read.
 */
export function memberAvatarKey(organizationId: string, memberId: string): string {
  return `${organizationId}/members/${memberId}.webp`;
}

export async function uploadMemberAvatar(
  supabase: SupabaseClient<Database>,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ error: string | null }> {
  const provider = activeProvider();
  if (provider === supabaseAvatarProvider) {
    try {
      await provider.upload(supabase, key, buffer, contentType);
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Couldn't upload this photo." };
    }
  }

  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedWrite(mode, key, buffer, contentType, {
    legacyWrite: async (k, b, ct) => {
      try {
        await r2AvatarProvider.upload(supabase, k, b, ct);
        return { error: null };
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Couldn't upload this photo." };
      }
    },
    targetWrite: async (k, b, ct) => {
      try {
        await uploadToR2Target("private", k, b, ct);
        return { error: null };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : "Couldn't mirror this photo to the private bucket.",
        };
      }
    },
  });
  if (mirrorError) {
    console.error(`avatar-storage: mirrored write to the private bucket failed for ${key}: ${mirrorError}`);
  }
  return { error };
}

/** Best-effort delete — mirrors the existing app-wide convention (see
 * removeAvatarObjectBestEffort's old doc comment) that losing track of an
 * orphaned storage object is a log line, never a user-facing error. */
export async function deleteMemberAvatarObject(
  supabase: SupabaseClient<Database>,
  key: string,
): Promise<void> {
  const provider = activeProvider();
  if (provider === supabaseAvatarProvider) {
    try {
      await provider.remove(supabase, key);
    } catch (err) {
      console.error(
        `avatar-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return;
  }

  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedRemove(mode, key, {
    legacyRemove: (k) => r2AvatarProvider.remove(supabase, k),
    targetRemove: (k) => removeFromR2Target("private", k),
  });
  if (error) {
    console.error(`avatar-storage: couldn't remove ${key}: ${error}`);
  }
  if (mirrorError) {
    console.error(`avatar-storage: mirrored delete on the private bucket failed for ${key}: ${mirrorError}`);
  }
}

/**
 * Resolves whatever is stored in `members.avatar_path` (or, for a legacy
 * row, `members.avatar_url`) into an actual URL the browser can load.
 * Understands two shapes so old data keeps rendering correctly through and
 * after a migration (Phase 11 backward compatibility):
 *
 *  - a full legacy URL (`avatar_url`, starts with "http") — a Supabase
 *    Storage public URL from before this abstraction existed. Returned
 *    as-is; these are public and don't expire, so there's nothing to
 *    regenerate.
 *  - a bare provider-independent object key (`avatar_path`,
 *    `{organization_id}/members/{member_id}.webp`) — resolved through the
 *    currently active provider on every call. Never cache this return
 *    value: for the R2 provider it's a short-lived presigned URL.
 *
 * `null`/empty input returns `null` (no avatar) rather than throwing.
 */
export async function getMemberAvatarUrl(
  supabase: SupabaseClient<Database>,
  pathOrLegacyUrl: string | null | undefined,
): Promise<string | null> {
  if (!pathOrLegacyUrl) return null;
  if (/^https?:\/\//i.test(pathOrLegacyUrl)) return pathOrLegacyUrl;
  const provider = activeProvider();
  try {
    if (provider === supabaseAvatarProvider) {
      return await provider.getDisplayUrl(supabase, pathOrLegacyUrl);
    }
    const mode = resolveR2RolloutMode();
    const { result } = await routedRead<string>(mode, pathOrLegacyUrl, {
      legacyRead: (k) => r2AvatarProvider.getDisplayUrl(supabase, k),
      targetRead: (k) => signR2TargetGetUrl("private", k, PRIVATE_SIGNED_URL_TTL_SECONDS),
      targetExists: (k) => existsInR2Target("private", k),
      targetConfigured: isR2TargetConfigured("private"),
    });
    return result;
  } catch (err) {
    console.error(
      `avatar-storage: couldn't resolve a URL for ${pathOrLegacyUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** Resolves display URLs for a batch of members in parallel — the shape
 * every list query needs (Members list, CSV-adjacent screens), rather than
 * every call site hand-rolling its own Promise.all. */
export async function getMemberAvatarUrls(
  supabase: SupabaseClient<Database>,
  paths: (string | null | undefined)[],
): Promise<(string | null)[]> {
  return Promise.all(paths.map((p) => getMemberAvatarUrl(supabase, p)));
}
