import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { serverEnv } from "@/core/config/server";
import { supabaseAvatarProvider } from "./providers/supabase-avatar-provider";
import { r2AvatarProvider } from "./providers/r2-avatar-provider";
import type { AvatarStorageProvider } from "./providers/avatar-provider";

/**
 * A member's optional ID card image, on the exact same storage abstraction
 * and active-provider switch as their avatar (core/storage/avatar-storage.ts)
 * — same bucket/credentials/RLS, same "deterministic key means a replace is
 * an atomic overwrite" reasoning, just a different object key so the two
 * photos never collide. Kept as its own small module (not folded into
 * avatar-storage.ts) so that file's own doc comments — specifically about
 * "a member's avatar" — stay accurate rather than becoming generic.
 *
 * Reuses the `member-avatars` Supabase Storage bucket rather than a new one:
 * its insert/update/delete RLS policies (migration 0015) only check that the
 * key's first path segment is an organization the caller belongs to
 * (`(storage.foldername(name))[1]::uuid = any (app.current_user_org_ids())`)
 * — `memberIdCardKey()` below still puts `organization_id` first, so it
 * passes the exact same policy with no storage-side migration needed.
 */
function activeProvider(): AvatarStorageProvider {
  return serverEnv.AVATAR_STORAGE_PROVIDER === "r2" ? r2AvatarProvider : supabaseAvatarProvider;
}

/** `{organization_id}/members/{member_id}/id-card.{ext}` — deliberately
 * nested under its own `/id-card` path rather than a sibling of the avatar
 * key (`{organization_id}/members/{member_id}.webp`), so the two can never
 * collide or be confused for one another. `ext` is `webp` for an image (run
 * through Sharp) or `pdf` for a PDF document (stored as-is, never processed
 * by Sharp) — a replace that changes kind (e.g. PDF -> photo) still lands on
 * a *different* key, which is why `replaceMemberIdCard` explicitly deletes
 * the old key when it differs from the new one, rather than relying on the
 * upload alone to be an atomic overwrite. */
export function memberIdCardKey(organizationId: string, memberId: string, ext: "webp" | "pdf" = "webp"): string {
  return `${organizationId}/members/${memberId}/id-card.${ext}`;
}

export async function uploadMemberIdCard(
  supabase: SupabaseClient<Database>,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<{ error: string | null }> {
  try {
    await activeProvider().upload(supabase, key, buffer, contentType);
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't upload this ID card." };
  }
}

/** Best-effort delete — same convention as deleteMemberAvatarObject: an
 * orphaned storage object is a log line, never a user-facing error. */
export async function deleteMemberIdCardObject(
  supabase: SupabaseClient<Database>,
  key: string,
): Promise<void> {
  try {
    await activeProvider().remove(supabase, key);
  } catch (err) {
    console.error(
      `id-card-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Same two-shape resolution as getMemberAvatarUrl: a legacy full URL is
 * returned as-is, a bare provider-independent key is resolved through the
 * currently active provider on every call (never cached — for R2 this is a
 * short-lived signed URL). `null`/empty input returns `null`. */
export async function getMemberIdCardUrl(
  supabase: SupabaseClient<Database>,
  pathOrLegacyUrl: string | null | undefined,
): Promise<string | null> {
  if (!pathOrLegacyUrl) return null;
  if (/^https?:\/\//i.test(pathOrLegacyUrl)) return pathOrLegacyUrl;
  try {
    return await activeProvider().getDisplayUrl(supabase, pathOrLegacyUrl);
  } catch (err) {
    console.error(
      `id-card-storage: couldn't resolve a URL for ${pathOrLegacyUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}
