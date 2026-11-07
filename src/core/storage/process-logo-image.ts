import "server-only";
import sharp from "sharp";

/** A gym logo is drawn fairly large on the receipt image/PDF (unlike a small
 * avatar circle), so it gets more headroom than AVATAR_DIMENSION. */
export const LOGO_MAX_DIMENSION = 512;
const WEBP_QUALITY = 88;

export type ProcessedLogo = {
  buffer: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
};

/**
 * Runs an uploaded gym logo through Sharp. The logo is always shown in a
 * square slot (header, sidebar, receipts), so it is centre-cropped to fill
 * the whole square — no letterbox bars or padding. `fit: "cover"` also
 * upscales a small source so the square is always full.
 */
export async function processLogoImage(input: Buffer): Promise<ProcessedLogo> {
  try {
    const { data, info } = await sharp(input, { failOn: "error" })
      .rotate()
      .resize(LOGO_MAX_DIMENSION, LOGO_MAX_DIMENSION, {
        fit: "cover",
        position: "centre",
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });

    return { buffer: data, contentType: "image/webp", width: info.width, height: info.height };
  } catch {
    throw new Error("That doesn't look like a valid image.");
  }
}
