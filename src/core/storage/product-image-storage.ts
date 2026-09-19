import "server-only";
import sharp from "sharp";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isR2Configured, isR2TargetConfigured, r2Client, resolveR2RolloutMode } from "./r2-client";
import {
  routedWrite,
  routedRemove,
  routedRead,
  uploadToR2Target,
  removeFromR2Target,
  existsInR2Target,
} from "./r2-router";
import { buildPublicR2Url } from "./r2-object-key";

/**
 * Inventory product photos — always Cloudflare R2, served through
 * short-lived presigned GET URLs on the legacy bucket (same model as
 * member avatars on the R2 provider). Unlike avatars there is no Supabase
 * fallback: product images were built for R2 from the start, so there is
 * nothing to migrate and no provider switch to honour.
 *
 * The key is deterministic, `{organization_id}/inventory/{product_id}.webp`,
 * so replacing an image is an atomic overwrite of the same object and there
 * is never an orphaned previous file to chase.
 *
 * ---------------------------------------------------------------------
 * R2 storage migration (see CLAUDE.md's "R2 storage migration" note):
 * product images are classified "public" in the new architecture (they'll
 * eventually be served as a plain CDN URL, not a signed one), but in
 * "legacy" rollout mode — the default, and all of production today —
 * nothing here changes: every read/write still goes through the private,
 * presigned legacy-bucket path exactly as before this migration. Only
 * "target" mode actually switches product images over to a public CDN URL;
 * "mirror"/"prefer-target" mirror writes to the new public bucket while
 * still signing legacy-bucket reads (or, for "prefer-target", the new
 * bucket's CDN URL once the object is confirmed to exist there).
 * ---------------------------------------------------------------------
 */

/** Longest edge of the stored image. Product cards render at ≤ 96px and the
 * detail page at ≤ 320px — 800 leaves headroom for 2–3× screens. */
const PRODUCT_IMAGE_MAX_EDGE = 800;
const WEBP_QUALITY = 80;
const SIGNED_URL_TTL_SECONDS = 600;
const CONTENT_TYPE = "image/webp";

export function productImageKey(organizationId: string, productId: string): string {
  return `${organizationId}/inventory/${productId}.webp`;
}

export { isR2Configured as isProductImageStorageConfigured };

/** Compresses and validates in one step — Sharp has to decode the bytes to
 * re-encode them, so a renamed non-image fails here rather than being
 * trusted for its extension. `fit: "inside"` keeps the whole product in
 * frame (a bottle cropped to a square loses its label); the card crops for
 * display with object-cover, the stored file does not. */
export async function compressProductImage(input: Buffer): Promise<Buffer> {
  try {
    return await sharp(input, { failOn: "error" })
      .rotate()
      .resize(PRODUCT_IMAGE_MAX_EDGE, PRODUCT_IMAGE_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
  } catch {
    throw new Error("That doesn't look like a valid image.");
  }
}

async function legacyUploadProductImage(key: string, buffer: Buffer): Promise<{ error: string | null }> {
  try {
    const { client, bucket } = r2Client("legacy");
    await client.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: CONTENT_TYPE }),
    );
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't upload this image." };
  }
}

export async function uploadProductImage(key: string, buffer: Buffer): Promise<{ error: string | null }> {
  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedWrite(mode, key, buffer, CONTENT_TYPE, {
    legacyWrite: (k, b) => legacyUploadProductImage(k, b),
    targetWrite: async (k, b, ct) => {
      try {
        await uploadToR2Target("public", k, b, ct);
        return { error: null };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : "Couldn't mirror this image to the public bucket.",
        };
      }
    },
  });
  if (mirrorError) {
    console.error(
      `product-image-storage: mirrored write to the public bucket failed for ${key}: ${mirrorError}`,
    );
  }
  return { error };
}

async function legacyRemoveProductImage(key: string): Promise<void> {
  const { client, bucket } = r2Client("legacy");
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** Best-effort — losing track of an object is a log line, never a
 * user-facing error (same convention as deleteMemberAvatarObject). */
export async function deleteProductImage(key: string): Promise<void> {
  const mode = resolveR2RolloutMode();
  const { error, mirrorError } = await routedRemove(mode, key, {
    legacyRemove: (k) => legacyRemoveProductImage(k),
    targetRemove: (k) => removeFromR2Target("public", k),
  });
  if (error) {
    console.error(`product-image-storage: couldn't remove ${key}: ${error}`);
  }
  if (mirrorError) {
    console.error(
      `product-image-storage: mirrored delete on the public bucket failed for ${key}: ${mirrorError}`,
    );
  }
}

async function legacySignedProductImageUrl(key: string): Promise<string | null> {
  if (!isR2Configured()) return null;
  try {
    const { client, bucket } = r2Client("legacy");
    return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: SIGNED_URL_TTL_SECONDS,
    });
  } catch (err) {
    console.error(
      `product-image-storage: couldn't sign ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** Presigning (or, once past "legacy" mode, building a CDN URL) is cheap
 * local work, so resolving a whole product list per render is fine. Never
 * cache the result — the legacy branch's presigned URL is short-lived. */
export async function getProductImageUrl(key: string | null | undefined): Promise<string | null> {
  if (!key) return null;
  const mode = resolveR2RolloutMode();
  try {
    const { result } = await routedRead<string | null>(mode, key, {
      legacyRead: (k) => legacySignedProductImageUrl(k),
      targetRead: async (k) => buildPublicR2Url(k),
      targetExists: (k) => existsInR2Target("public", k),
      targetConfigured: isR2TargetConfigured("public"),
    });
    return result;
  } catch (err) {
    console.error(
      `product-image-storage: couldn't resolve a URL for ${key}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/** id → display URL for every product that has an image. */
export async function getProductImageUrls(
  products: { id: string; image_path: string | null }[],
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    products
      .filter((p) => p.image_path)
      .map(async (p) => [p.id, await getProductImageUrl(p.image_path)] as const),
  );
  const out: Record<string, string> = {};
  for (const [id, url] of entries) if (url) out[id] = url;
  return out;
}
