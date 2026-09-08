import "server-only";
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { serverEnv } from "@/core/config/server";
import type { AvatarStorageProvider } from "./avatar-provider";

/** How long a signed GET URL stays valid. Regenerated fresh on every
 * server render (see getMemberAvatarUrl in avatar-storage.ts) — nothing in
 * this app persists a signed URL, so this only has to outlive one page
 * load's <img> fetch, not a caching window. */
const SIGNED_URL_TTL_SECONDS = 300;

function requireR2Config() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = serverEnv;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error(
      "Cloudflare R2 isn't configured for this deployment (set R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME).",
    );
  }
  return { accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET_NAME };
}

// Module-level singleton — credentials never change at runtime, and the S3
// client itself holds no per-request state, unlike the Supabase provider,
// which has to reuse the caller's own RLS-scoped client instead.
let cachedClient: { client: S3Client; accountId: string } | null = null;

function r2Client(accountId: string, accessKeyId: string, secretAccessKey: string): S3Client {
  if (cachedClient && cachedClient.accountId === accountId) return cachedClient.client;
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    // R2's own docs call this out as required for compatibility with its
    // S3 implementation, unlike AWS S3 itself which defaults to virtual-
    // hosted-style addressing.
    forcePathStyle: true,
  });
  cachedClient = { client, accountId };
  return client;
}

/**
 * R2 is used through the plain S3-compatible API (Cloudflare's own
 * documented integration path — there is no separate "R2 SDK"). The bucket
 * is private (no public-access flag, no custom domain) by deliberate
 * choice — see CLAUDE.md's avatar-storage-abstraction note on Phase 8's
 * public-vs-signed tradeoff: member photos are only ever served through a
 * short-lived presigned GET URL minted here, never a stable public URL.
 * R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY never leave this server-only
 * module — nothing here is importable from a "use client" file or from
 * features/** (see eslint.config.mjs's boundary rule, extended to cover
 * this file the same way it already covers service-client.ts).
 */
export const r2AvatarProvider: AvatarStorageProvider = {
  async upload(_supabase, key, buffer, contentType) {
    const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
    const client = r2Client(accountId, accessKeyId, secretAccessKey);
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }),
    );
  },

  async remove(_supabase, key) {
    const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
    const client = r2Client(accountId, accessKeyId, secretAccessKey);
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  },

  async getDisplayUrl(_supabase, key) {
    const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
    const client = r2Client(accountId, accessKeyId, secretAccessKey);
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: SIGNED_URL_TTL_SECONDS,
    });
  },
};

/** Used only by the migration tool (scripts/migrate-avatars-to-r2.mjs) to
 * confirm an uploaded object really exists in R2, with its real size, before
 * the migration ever touches members.avatar_path — Phase 9/10's "verify
 * before switching the database value" requirement. Not used by the app's
 * own request-time upload path, which trusts a non-error PutObjectCommand
 * response the same way every other write in this app trusts a non-error
 * Supabase response. */
export async function headR2Object(
  key: string,
): Promise<{ exists: true; size: number; contentType: string | null } | { exists: false }> {
  const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
  const client = r2Client(accountId, accessKeyId, secretAccessKey);
  try {
    const res = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { exists: true, size: res.ContentLength ?? 0, contentType: res.ContentType ?? null };
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "NotFound" || name === "NoSuchKey") return { exists: false };
    throw err;
  }
}
