import "server-only";
import type { AvatarStorageProvider } from "./avatar-provider";

const MEMBER_AVATARS_BUCKET = "member-avatars";

/**
 * Wraps today's Supabase Storage behavior behind the provider interface —
 * this is the pre-R2 implementation, unchanged in substance, just moved
 * out from under src/features/members/actions.ts so the R2 provider can
 * sit next to it. `upsert: true` (not the old `upsert: false` + unique
 * timestamped key) because the object key is now deterministic per member
 * (`{organization_id}/members/{member_id}.webp`, see avatar-storage.ts) —
 * a replace is just an atomic overwrite of the same key, which Supabase
 * Storage (like any S3-compatible PUT) either fully applies or leaves the
 * previous object untouched, never a partial write.
 */
export const supabaseAvatarProvider: AvatarStorageProvider = {
  async upload(supabase, key, buffer, contentType) {
    const { error } = await supabase.storage
      .from(MEMBER_AVATARS_BUCKET)
      .upload(key, buffer, { contentType, upsert: true });
    if (error) throw new Error(error.message);
  },

  async remove(supabase, key) {
    const { error } = await supabase.storage.from(MEMBER_AVATARS_BUCKET).remove([key]);
    if (error) throw new Error(error.message);
  },

  async getDisplayUrl(supabase, key) {
    const { data } = supabase.storage.from(MEMBER_AVATARS_BUCKET).getPublicUrl(key);
    return data.publicUrl;
  },
};
