import "server-only";
import sharp from "sharp";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isR2Configured, r2Client } from "./r2-client";

/**
 * Inventory product photos — always Cloudflare R2, private bucket, served
 * through short-lived presigned GET URLs (same model as member avatars on
 * the R2 provider). Unlike avatars there is no Supabase fallback: product
 * images were built for R2 from the start, so there is nothing to migrate
 * and no provider switch to honour.
 *
 * The key is deterministic, `{organization_id}/inventory/{product_id}.webp`,
 * so replacing an image is an atomic overwrite of the same object and there
 * is never an orphaned previous file to chase.
 */

/** Longest edge of the stored image. Product cards render at ≤ 96px and the
 * detail page at ≤ 320px — 800 leaves headroom for 2–3× screens. */
const PRODUCT_IMAGE_MAX_EDGE = 800;
const WEBP_QUALITY = 80;
const SIGNED_URL_TTL_SECONDS = 600;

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

export async function uploadProductImage(key: string, buffer: Buffer): Promise<{ error: string | null }> {
  try {
    const { client, bucket } = r2Client();
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: "image/webp" }));
    return { error: null };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't upload this image." };
  }
}

/** Best-effort — losing track of an object is a log line, never a
 * user-facing error (same convention as deleteMemberAvatarObject). */
export async function deleteProductImage(key: string): Promise<void> {
  try {
    const { client, bucket } = r2Client();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  } catch (err) {
    console.error(`product-image-storage: couldn't remove ${key}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Presigning is local HMAC work, no network round trip, so resolving a
 * whole product list per render is cheap. Never cache the result. */
export async function getProductImageUrl(key: string | null | undefined): Promise<string | null> {
  if (!key || !isR2Configured()) return null;
  try {
    const { client, bucket } = r2Client();
    return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: SIGNED_URL_TTL_SECONDS,
    });
  } catch (err) {
    console.error(`product-image-storage: couldn't sign ${key}: ${err instanceof Error ? err.message : String(err)}`);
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
