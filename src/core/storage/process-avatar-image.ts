import "server-only";
import sharp from "sharp";

/** Matches the largest size the Avatar component ever renders at (the
 * member-detail header, size={60}) with headroom for high-DPI screens —
 * comfortably enough resolution for an avatar without storing/serving a
 * full camera-resolution photo. */
export const AVATAR_DIMENSION = 400;
const WEBP_QUALITY = 82;

export type ProcessedAvatar = {
  buffer: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
};

/**
 * Runs an uploaded avatar through Sharp — this is both the compression step
 * and the real file-content validation (a renamed non-image file fails to
 * decode here and is rejected with a clear message, rather than being
 * trusted because its extension or declared MIME type looked right).
 *
 * - `.rotate()` with no argument auto-orients from the image's own EXIF tag,
 *   so a portrait phone photo doesn't end up sideways once the tag itself
 *   isn't carried over into the re-encoded file.
 * - `fit: "cover"` center-crops to a square — matching the Avatar
 *   component's own circular `object-cover` treatment, so what's stored is
 *   what's actually shown, not a letterboxed rectangle inside a circle.
 * - `withoutEnlargement: true` means a source smaller than
 *   AVATAR_DIMENSION is cropped to a square at its own resolution rather
 *   than upscaled — avatars don't need padding out to a size that isn't
 *   really there.
 * - WebP (not JPEG) unconditionally: it compresses photographic content
 *   comparably to JPEG at this quality while also preserving a transparent
 *   PNG's alpha channel instead of flattening it onto a solid background —
 *   one output format handles both source kinds correctly.
 */
export async function processAvatarImage(input: Buffer): Promise<ProcessedAvatar> {
  try {
    const { data, info } = await sharp(input, { failOn: "error" })
      .rotate()
      .resize(AVATAR_DIMENSION, AVATAR_DIMENSION, {
        fit: "cover",
        position: "centre",
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });

    return { buffer: data, contentType: "image/webp", width: info.width, height: info.height };
  } catch {
    throw new Error("That doesn't look like a valid image.");
  }
}
