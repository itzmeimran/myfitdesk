import "server-only";
import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { serverEnv } from "@/core/config/server";
import { r2Client } from "../r2-client";
import type { GymLogoStorageProvider } from "./gym-logo-provider";

/**
 * Gym logos on the LEGACY R2 bucket, through the same shared client/bucket
 * member avatars use for that bucket (`r2Client("legacy")`, r2-client.ts)
 * — under a `gym-logo.webp` key — but returning a stable public URL instead
 * of a presigned one; see gym-logo-provider.ts for why the two can't share
 * one interface. Requires the legacy bucket (or a connected custom domain)
 * to actually be public; R2_LEGACY_PUBLIC_URL_BASE names where that public
 * access is reachable.
 *
 * IMPORTANT — deliberately NOT R2_PUBLIC_URL_BASE: the R2 storage migration
 * (see CLAUDE.md's "R2 storage migration" note) repurposes that variable to
 * mean the NEW myfitdesk-public bucket's CDN root
 * (https://cdn.myfitdesk.app). This provider still writes to the single OLD
 * bucket (R2_BUCKET_NAME) — building its URL from R2_PUBLIC_URL_BASE would
 * mean that simply setting the new var (which the migration's own env
 * setup does) silently points every *legacy* gym-logo URL at an object
 * that only exists in the *new* bucket, breaking every logo the moment
 * that var is set and before any rollout-mode migration work has even
 * started. That is exactly the "presence of new credentials changes
 * production behavior" failure the rollout-safety rules forbid, so this
 * provider was moved onto its own dedicated var instead. Nothing about its
 * actual behavior changed: this var was already effectively required for
 * an R2-backed gym logo, it just didn't have its own name before.
 *
 * The "target" (new public bucket) equivalent lives in
 * src/core/storage/r2-router.ts's `uploadToR2Target("public", ...)` +
 * src/core/storage/r2-object-key.ts's `buildPublicR2Url()` — only reached
 * once R2_STORAGE_ROLLOUT_MODE moves past "legacy" (gym-logo-storage.ts).
 */
function requireLegacyPublicUrlBase(): string {
  const base = serverEnv.R2_LEGACY_PUBLIC_URL_BASE;
  if (!base) {
    // Deliberately a hard failure, not a fallback to a presigned URL: a
    // presigned URL expires, and this one gets embedded in emails that may
    // be opened long after that — better a clear "not set up yet" error
    // here than a logo that silently 403s in someone's inbox next week.
    throw new Error(
      "R2_LEGACY_PUBLIC_URL_BASE isn't set — a gym logo on the legacy R2 bucket needs a durable public URL, not a short-lived signed one. " +
        "Enable public access on the legacy R2 bucket (or a custom domain) and set R2_LEGACY_PUBLIC_URL_BASE to its base URL.",
    );
  }
  return base.replace(/\/+$/, "");
}

/** Only `upload` needs the durable public URL — `remove` just needs the
 * object's key, which it already has. Kept as its own check so a delete
 * never fails over a missing R2_LEGACY_PUBLIC_URL_BASE it doesn't need. */
export function isLegacyGymLogoPublicUrlConfigured(): boolean {
  return Boolean(serverEnv.R2_LEGACY_PUBLIC_URL_BASE);
}

export const r2GymLogoProvider: GymLogoStorageProvider = {
  async upload(_supabase, key, buffer, contentType) {
    const publicUrlBase = requireLegacyPublicUrlBase();
    const { client, bucket } = r2Client("legacy");
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }),
    );
    return `${publicUrlBase}/${key}`;
  },

  async remove(_supabase, key) {
    const { client, bucket } = r2Client("legacy");
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  },
};
