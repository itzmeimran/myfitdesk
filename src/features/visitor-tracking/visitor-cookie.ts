import {
  VISITOR_COOKIE,
  VISITOR_COOKIE_MAX_AGE_SECONDS,
  isTrackedPublicPath,
} from "./constants";

/** Next's router prefetch and the browser's own prefetch hint are not real visits. */
export function isPrefetchRequest(headers: Headers): boolean {
  const purpose = (headers.get("purpose") ?? headers.get("sec-purpose") ?? "").toLowerCase();
  return purpose.includes("prefetch") || headers.has("next-router-prefetch");
}

export type VisitorCookie = {
  name: string;
  value: string;
  httpOnly: true;
  secure: true;
  sameSite: "lax";
  path: "/";
  maxAge: number;
};

/**
 * Decides whether this request should be given a visitor cookie. Returns the
 * cookie to set, or null. Pure, so the proxy only has to apply the result.
 * `secure` is always true: browsers accept Secure cookies on http://localhost.
 */
export function visitorCookieFor(input: {
  pathname: string;
  headers: Headers;
  hasCookie: boolean;
  newId?: () => string;
}): VisitorCookie | null {
  if (input.hasCookie) return null;
  if (!isTrackedPublicPath(input.pathname)) return null;
  if (isPrefetchRequest(input.headers)) return null;
  return {
    name: VISITOR_COOKIE,
    value: (input.newId ?? (() => crypto.randomUUID()))(),
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: VISITOR_COOKIE_MAX_AGE_SECONDS,
  };
}
