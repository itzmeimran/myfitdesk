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
 * Runs an uploaded gym logo through Sharp — the server-side counterpart of
 * `processAvatarImage`, with one deliberate difference: `fit: "contain"`
 * rather than `"cover"`. A member avatar is always shown in a circular crop
 * where cropping to a square is correct; a gym logo (often a wordmark or a
 * non-square mark) is shown intact next to the gym's name on a receipt —
 * cropping it the way an avatar is cropped would cut off real content.
 * `contain` letterboxes onto a transparent canvas instead, and WebP (not
 * JPEG) is what makes that transparency survive.
 */
export async function processLogoImage(input: Buffer): Promise<ProcessedLogo> {
  try {
    const { data, info } = await sharp(input, { failOn: "error" })
      .rotate()
      .resize(LOGO_MAX_DIMENSION, LOGO_MAX_DIMENSION, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });

    return { buffer: data, contentType: "image/webp", width: info.width, height: info.height };
  } catch {
    throw new Error("That doesn't look like a valid image.");
  }
}
