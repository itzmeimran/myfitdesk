/** Shared by the client picker (fast feedback, and the threshold above
 * which it downscales before sending) and the server action (the
 * authoritative check). Not server-only — "use client" files import it.
 *
 * The server action's body limit is 6 MB (next.config.ts), but Vercel caps a
 * function's request body at 4.5 MB, so the picker shrinks anything larger
 * than CLIENT_RESIZE_THRESHOLD_BYTES in the browser first. The server still
 * re-compresses with Sharp either way; the stored file is typically < 100 KB. */
export const MAX_PRODUCT_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024;
export const PRODUCT_IMAGE_MAX_SIZE_LABEL = "4 MB";
export const CLIENT_RESIZE_THRESHOLD_BYTES = 1024 * 1024;
/** Longest edge the browser downscales to before upload. */
export const CLIENT_RESIZE_MAX_EDGE = 1600;
/** Shown when an iPhone HEIC photo reaches a browser that can't convert it
 * (Chrome/Firefox on desktop) — Safari converts it to JPEG before upload,
 * and the server can't decode HEIC at all. */
export const HEIC_UNSUPPORTED =
  "This is an iPhone HEIC photo, which this browser can't convert. Open it, export or share it as JPG, and upload that.";
