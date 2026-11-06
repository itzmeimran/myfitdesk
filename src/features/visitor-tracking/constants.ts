/** Shared by the proxy, the API route and the client tracker. No server-only imports. */

export const VISITOR_COOKIE = "mf_vid";
export const VISITOR_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/**
 * Public pages today belong to the MyFitDesk site, not to a gym, so they are
 * recorded against this nil id. Replace with a real gym id once public pages
 * with a gym context exist (see migration 0164).
 */
export const PLATFORM_GYM_ID = "00000000-0000-0000-0000-000000000000";

/** Pages that are counted. Every entry must also be in the matcher in src/proxy.ts (a test checks this). */
export const TRACKED_PUBLIC_PATHS = [
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/terms",
  "/privacy",
  "/data-deletion",
] as const;

export function isTrackedPublicPath(pathname: string): boolean {
  return (TRACKED_PUBLIC_PATHS as readonly string[]).includes(pathname);
}

export const TRACK_ENDPOINT = "/api/track";
export const MAX_PATH_LENGTH = 300;

// Any UUID shape, including the nil id (zod's .uuid() is stricter than we want).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
