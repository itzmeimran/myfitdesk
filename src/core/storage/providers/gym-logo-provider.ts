import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

/**
 * The shape every gym-logo storage backend implements. Deliberately NOT the
 * same `AvatarStorageProvider` interface member avatars use, even though
 * both wrap Supabase Storage/R2 — a gym logo needs a URL that stays valid
 * indefinitely (it's embedded in emails that may be opened days later),
 * while `AvatarStorageProvider.getDisplayUrl` is allowed to return a
 * short-lived presigned URL re-resolved on every render. `upload` returns
 * that durable URL directly rather than requiring a second resolve step.
 */
export type GymLogoStorageProvider = {
  upload(
    supabase: SupabaseClient<Database>,
    key: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string>;
  remove(supabase: SupabaseClient<Database>, key: string): Promise<void>;
};
