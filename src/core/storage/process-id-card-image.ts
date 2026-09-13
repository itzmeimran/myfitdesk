import "server-only";
import sharp from "sharp";

/** An ID card photo is a document, read in full — unlike an avatar it's
 * never shown as a small circle, so it gets real resolution to keep small
 * print legible while still bounding the file size. */
export const ID_CARD_MAX_DIMENSION = 1400;
const WEBP_QUALITY = 85;

export type ProcessedIdCard = {
  buffer: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
};

/**
 * Server-side counterpart of `processAvatarImage`/`processLogoImage`, for a
 * member's optional ID card photo. Deliberately `fit: "inside"` rather than
 * either avatar's `"cover"` (would crop a corner of the document off) or the
 * logo's `"contain"` (would pad it onto a transparent canvas for no reason
 * — a document photo already has its own background) — just scales down to
 * fit within the bounding box, keeping the whole card visible at its own
 * aspect ratio. `.rotate()` with no argument auto-orients from EXIF, same as
 * every other image pipeline in this app. Also the real file-content
 * validation: a renamed non-image fails to decode here and is rejected with
 * a clear message rather than trusted because its extension looked right.
 */
export async function processIdCardImage(input: Buffer): Promise<ProcessedIdCard> {
  try {
    const { data, info } = await sharp(input, { failOn: "error" })
      .rotate()
      .resize(ID_CARD_MAX_DIMENSION, ID_CARD_MAX_DIMENSION, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer({ resolveWithObject: true });

    return { buffer: data, contentType: "image/webp", width: info.width, height: info.height };
  } catch {
    throw new Error("That doesn't look like a valid image.");
  }
}
