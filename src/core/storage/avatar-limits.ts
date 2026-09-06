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
