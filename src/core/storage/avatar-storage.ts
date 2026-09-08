import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { serverEnv } from "@/core/config/server";
import { supabaseAvatarProvider } from "./providers/supabase-avatar-provider";
import { r2AvatarProvider } from "./providers/r2-avatar-provider";
import type { AvatarStorageProvider } from "./providers/avatar-provider";

/**
 * Storage-provider-independent avatar service — the only module
 * `src/features/members/actions.ts` (or anything else in the app) should
 * ever import to touch a member's avatar. Nothing outside this file and
 * `providers/*` knows whether a photo lives in Supabase Storage or
 * Cloudflare R2.
 *
 * One process-wide switch, `AVATAR_STORAGE_PROVIDER`, decides which
 * provider every *new* write goes to. It is NOT a per-record setting —
 * flipping it to "r2" means every existing member's avatar must already
 * have been copied into R2 under the identical key first (see
 * scripts/migrate-avatars-to-r2.mjs), or that member's photo will 404 the
 * moment this switch changes, since getMemberAvatarUrl() always resolves a
 * bare key through the *currently active* provider. This is a deliberate
 * simplification over a per-record "which provider wrote this" column:
 * the object key format is identical across both providers
 * (`{organization_id}/members/{member_id}.webp`), so once migration is
 * 100% verified there is nothing left for a per-record flag to distinguish.
 * Do not flip this in production before the migration report says so.
 */
function activeProvider(): AvatarStorageProvider {
  return serverEnv.AVATAR_STORAGE_PROVIDER === "r2" ? r2AvatarProvider : supabaseAvatarProvider;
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
  try {
    await activeProvider().upload(supabase, key, buffer, contentType);
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't upload this photo." };
  }
}

/** Best-effort delete — mirrors the existing app-wide convention (see
 * removeAvatarObjectBestEffort's old doc comment) that losing track of an
 * orphaned storage object is a log line, never a user-facing error. */
export async function deleteMemberAvatarObject(
  supabase: SupabaseClient<Database>,
  key: string,
): Promise<void> {
  try {
    await activeProvider().remove(supabase, key);
  } catch (err) {
    console.error(
      `avatar-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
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
  try {
    return await activeProvider().getDisplayUrl(supabase, pathOrLegacyUrl);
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
