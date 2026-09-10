import "server-only";
import type { GymLogoStorageProvider } from "./gym-logo-provider";

const GYM_LOGOS_BUCKET = "gym-logos";

/** Supabase Storage's own public bucket (migration 0018, owner-only write
 * by RLS) — unchanged in substance from the pre-abstraction client-side
 * upload this replaces, just moved server-side and given a deterministic
 * key (`upsert: true`) the same way member avatars were in the earlier R2
 * hardening pass. */
export const supabaseGymLogoProvider: GymLogoStorageProvider = {
  async upload(supabase, key, buffer, contentType) {
    const { error } = await supabase.storage
      .from(GYM_LOGOS_BUCKET)
      .upload(key, buffer, { contentType, upsert: true });
    if (error) throw new Error(error.message);

    const { data } = supabase.storage.from(GYM_LOGOS_BUCKET).getPublicUrl(key);
    return data.publicUrl;
  },

  async remove(supabase, key) {
    const { error } = await supabase.storage.from(GYM_LOGOS_BUCKET).remove([key]);
    if (error) throw new Error(error.message);
  },
};
