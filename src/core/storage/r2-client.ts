import "server-only";
import { S3Client } from "@aws-sdk/client-s3";
import { serverEnv } from "@/core/config/server";

/** Shared R2 connection for every object kind stored there (member avatars,
 * inventory product images). R2 is reached through the plain S3-compatible
 * API — Cloudflare's own documented path, there is no separate "R2 SDK".
 * Credentials never leave server-only modules. */
export function isR2Configured(): boolean {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = serverEnv;
  return Boolean(R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME);
}

export function requireR2Config() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = serverEnv;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error(
      "Cloudflare R2 isn't configured for this deployment (set R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME).",
    );
  }
  return { accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET_NAME };
}

// Module-level singleton — credentials never change at runtime, and the S3
// client holds no per-request state.
let cachedClient: { client: S3Client; accountId: string } | null = null;

export function r2Client(): { client: S3Client; bucket: string } {
  const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
  if (!cachedClient || cachedClient.accountId !== accountId) {
    cachedClient = {
      accountId,
      client: new S3Client({
        region: "auto",
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId, secretAccessKey },
        // Required by R2's S3 implementation (AWS S3 itself defaults to
        // virtual-hosted-style addressing).
        forcePathStyle: true,
      }),
    };
  }
  return { client: cachedClient.client, bucket };
}

/**
 * Resolves the app-wide `AVATAR_STORAGE_PROVIDER` switch into an actual
 * provider choice for one dual-provider storage module (member avatars, ID
 * cards, gym logos, expense receipts). "auto" (the default) prefers R2
 * whenever it's actually usable — Supabase Storage is the fallback for a
 * deployment that hasn't finished setting up R2, never the other way round.
 * An explicit "r2" or "supabase" in env always wins, for a deployment that
 * wants to pin one side (e.g. to keep reading data that only ever lived in
 * Supabase). `r2Ready` lets a caller require more than the four core R2
 * vars — gym logos also need `R2_PUBLIC_URL_BASE`, which member avatars and
 * ID cards don't (see gym-logo-storage.ts).
 */
export function resolveStorageProvider(r2Ready: boolean = isR2Configured()): "r2" | "supabase" {
  const explicit = serverEnv.AVATAR_STORAGE_PROVIDER;
  if (explicit === "r2") return "r2";
  if (explicit === "supabase") return "supabase";
  return r2Ready ? "r2" : "supabase";
}
