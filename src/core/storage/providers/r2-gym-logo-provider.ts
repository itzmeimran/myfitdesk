import "server-only";
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { serverEnv } from "@/core/config/server";
import type { GymLogoStorageProvider } from "./gym-logo-provider";

function requireR2Config() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = serverEnv;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error(
      "Cloudflare R2 isn't configured for this deployment (set R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET_NAME).",
    );
  }
  return { accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET_NAME };
}

/** Only `upload` needs a durable public URL — `remove` just needs the
 * object's key, which it already has. Kept separate so a delete never fails
 * over a missing R2_PUBLIC_URL_BASE it doesn't actually need. */
function requirePublicUrlBase(): string {
  const { R2_PUBLIC_URL_BASE } = serverEnv;
  if (!R2_PUBLIC_URL_BASE) {
    // Deliberately a hard failure, not a fallback to a presigned URL: a
    // presigned URL expires, and this one gets embedded in emails that may
    // be opened long after that — better a clear "not set up yet" error
    // here than a logo that silently 403s in someone's inbox next week.
    throw new Error(
      "R2_PUBLIC_URL_BASE isn't set — a gym logo needs a durable public URL, not a short-lived signed one. " +
        "Enable public access on the R2 bucket (or a custom domain) and set R2_PUBLIC_URL_BASE to its base URL.",
    );
  }
  return R2_PUBLIC_URL_BASE.replace(/\/+$/, "");
}

let cachedClient: { client: S3Client; accountId: string } | null = null;

function r2Client(accountId: string, accessKeyId: string, secretAccessKey: string): S3Client {
  if (cachedClient && cachedClient.accountId === accountId) return cachedClient.client;
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
  cachedClient = { client, accountId };
  return client;
}

/**
 * Gym logos on R2, through the same account/bucket member avatars use
 * (r2-avatar-provider.ts) but under a `gym-logos/` key prefix and returning
 * a stable public URL instead of a presigned one — see gym-logo-provider.ts
 * for why the two can't share one interface. Requires the bucket (or a
 * connected custom domain) to actually be public; R2_PUBLIC_URL_BASE names
 * where that public access is reachable.
 */
export const r2GymLogoProvider: GymLogoStorageProvider = {
  async upload(_supabase, key, buffer, contentType) {
    const publicUrlBase = requirePublicUrlBase();
    const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
    const client = r2Client(accountId, accessKeyId, secretAccessKey);
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType }),
    );
    return `${publicUrlBase}/${key}`;
  },

  async remove(_supabase, key) {
    const { accountId, accessKeyId, secretAccessKey, bucket } = requireR2Config();
    const client = r2Client(accountId, accessKeyId, secretAccessKey);
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  },
};
