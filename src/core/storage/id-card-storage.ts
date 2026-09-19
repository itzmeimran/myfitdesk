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
import {
  assertPrivateObjectKeyAccess,
  PRIVATE_SIGNED_URL_TTL_SECONDS,
} from "./r2-object-key";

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
 *
 * ---------------------------------------------------------------------
 * R2 storage migration (see CLAUDE.md's "R2 storage migration" note): ID
 * cards are classified "private" — same target bucket as member avatars —
 * and follow the exact same rollout-mode dispatch avatar-storage.ts does.
 * In "legacy" mode (the default, all of production today) nothing here
 * changes. See avatar-storage.ts's own doc comment for the full per-mode
 * behavior; it's identical here, just against the ID card's own key.
 * ---------------------------------------------------------------------
 */
function activeProvider(): AvatarStorageProvider {
  return resolveStorageProvider() === "r2" ? r2AvatarProvider : supabaseAvatarProvider;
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
  const provider = activeProvider();
  if (provider === supabaseAvatarProvider) {
    try {
      await provider.upload(supabase, key, buffer, contentType);
      return { error: null };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Couldn't upload this ID card." };
    }
  }

  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedWrite(mode, key, buffer, contentType, {
    legacyWrite: async (k, b, ct) => {
      try {
        await r2AvatarProvider.upload(supabase, k, b, ct);
        return { error: null };
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Couldn't upload this ID card." };
      }
    },
    targetWrite: async (k, b, ct) => {
      try {
        await uploadToR2Target("private", k, b, ct);
        return { error: null };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : "Couldn't mirror this ID card to the private bucket.",
        };
      }
    },
  });
  if (mirrorError) {
    console.error(`id-card-storage: mirrored write to the private bucket failed for ${key}: ${mirrorError}`);
  }
  return { error };
}

/** Best-effort delete — same convention as deleteMemberAvatarObject: an
 * orphaned storage object is a log line, never a user-facing error. */
export async function deleteMemberIdCardObject(
  supabase: SupabaseClient<Database>,
  key: string,
): Promise<void> {
  const provider = activeProvider();
  if (provider === supabaseAvatarProvider) {
    try {
      await provider.remove(supabase, key);
    } catch (err) {
      console.error(
        `id-card-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`,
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
    console.error(`id-card-storage: couldn't remove ${key}: ${error}`);
  }
  if (mirrorError) {
    console.error(`id-card-storage: mirrored delete on the private bucket failed for ${key}: ${mirrorError}`);
  }
}

/** Same two-shape resolution as getMemberAvatarUrl: a legacy full URL is
 * returned as-is, a bare provider-independent key is resolved through the
 * currently active provider on every call (never cached — for R2 this is a
 * short-lived signed URL). `null`/empty input returns `null`. */
export async function getMemberIdCardUrl(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  pathOrLegacyUrl: string | null | undefined,
): Promise<string | null> {
  if (!pathOrLegacyUrl) return null;
  if (/^https?:\/\//i.test(pathOrLegacyUrl)) return pathOrLegacyUrl;
  try {
    assertPrivateObjectKeyAccess(pathOrLegacyUrl, organizationId);
    const provider = activeProvider();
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
      `id-card-storage: couldn't resolve a URL for ${pathOrLegacyUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}
