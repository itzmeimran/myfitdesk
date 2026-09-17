/**
 * Single source of truth for the avatar upload size ceiling — imported by
 * both the client-side picker (fast feedback before a network round trip)
 * and the server action that does the authoritative check
 * (replaceMemberAvatar, src/features/members/actions.ts). Deliberately not
 * in a "server-only" module: this file has to be importable from "use
 * client" components too.
 *
 * This bounds the *original* upload a member's photo can be before it's
 * processed down to a small WebP — the stored file itself ends up far
 * smaller than this (see process-avatar-image.ts). 5 MB comfortably covers
 * an unedited phone-camera photo without being large enough to make a
 * client-side stall or a server-side abuse vector out of ordinary use.
 */
export const MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024;
export const AVATAR_MAX_SIZE_LABEL = "5 MB";

/** A member ID card accepts a photo (same pipeline as an avatar) or a PDF
 * (stored as-is — see core/storage/id-card-storage.ts). Shared with the
 * native file-picker `accept` attribute on every ID card upload control. */
export const ID_CARD_ACCEPT = "image/*,application/pdf";

/** Whether a stored ID card path/URL is a PDF rather than a photo. Works on
 * a bare provider key, a Supabase public URL, or an R2 presigned URL — all
 * three keep the object key (ending `.pdf` or `.webp`) in the path before
 * any `?query`, so a plain suffix check is reliable regardless of provider. */
export function isPdfPath(pathOrUrl: string | null | undefined): boolean {
  if (!pathOrUrl) return false;
  return /\.pdf(\?|$)/i.test(pathOrUrl);
}
