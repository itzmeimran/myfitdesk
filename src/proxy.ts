import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isAuthApiError, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { publicEnv } from "@/core/config/public";
import { PERF_REQUEST_ID_HEADER, PERF_ROUTE_HEADER } from "@/core/perf/headers";
import { JWT_SKEW_RETRY_DELAYS_MS, delay } from "@/core/db/clock-skew";
import { safeDashboardReturnTo } from "@/core/auth/return-to";
import { VISITOR_COOKIE } from "@/features/visitor-tracking/constants";
import { visitorCookieFor } from "@/features/visitor-tracking/visitor-cookie";

// Public pages with no session logic: the proxy runs for them only to issue
// the visitor cookie. Must also be listed in `config.matcher` below.
const PUBLIC_COOKIE_ONLY_PATHS = new Set([
  "/forgot-password", "/reset-password", "/terms", "/privacy", "/data-deletion",
]);

// Refreshes the Supabase session cookie and redirects unauthenticated
// requests away from protected routes. This is a UX optimisation, not the
// authorization boundary — RLS and the server-side session check in each
// protected layout are what actually enforce access (plan.md §18.2).
export async function proxy(request: NextRequest) {
  // Every Supabase call made while serving this request is tagged with
  // these two headers, which is what lets the performance dashboard show a
  // page's queries as one waterfall instead of a flat list. They travel
  // in-band because Next gives no hook that wraps an RSC render — see
  // src/core/perf/server-context.ts. Request headers only: they are never
  // set on the response, so nothing is exposed to the browser.
  const requestId = crypto.randomUUID();
  const perfHeaders = () => {
    const headers = new Headers(request.headers);
    headers.set(PERF_REQUEST_ID_HEADER, requestId);
    headers.set(PERF_ROUTE_HEADER, request.nextUrl.pathname);
    return headers;
  };

  let response = NextResponse.next({ request: { headers: perfHeaders() } });

  // Visitor cookie for public-page analytics. Decided once here and applied to
  // whichever response is finally returned (the Supabase client below can
  // replace `response`). Redirects don't carry it: the page they land on will.
  const visitorCookie = visitorCookieFor({
    pathname: request.nextUrl.pathname,
    headers: request.headers,
    hasCookie: request.cookies.has(VISITOR_COOKIE),
  });
  const withVisitorCookie = (res: NextResponse) => {
    if (visitorCookie) {
      const { name, value, ...options } = visitorCookie;
      res.cookies.set(name, value, options);
    }
    return res;
  };

  // Pages that only need the visitor cookie skip the auth work entirely.
  if (PUBLIC_COOKIE_ONLY_PATHS.has(request.nextUrl.pathname)) return withVisitorCookie(response);

  // Sign-in/sign-up submissions (a POST to /login or /signup) must not run the
  // token check below. The Server Action handling them creates the new session
  // and sets its cookies itself; if an old, dead cookie is still in the browser,
  // the check here fails to refresh it and writes cookie *deletions* onto the
  // same response, which can erase the session cookie the action just set. The
  // user then lands signed out right after a successful login.
  const isAuthPath =
    request.nextUrl.pathname.startsWith("/login") || request.nextUrl.pathname.startsWith("/signup");
  if (isAuthPath && request.method !== "GET" && request.method !== "HEAD") {
    return withVisitorCookie(response);
  }

  const supabase = createServerClient(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          // Rebuilt from `request` so the cookies just written above are
          // carried through; perfHeaders() re-reads them for that reason.
          response = NextResponse.next({ request: { headers: perfHeaders() } });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  // Local signature check against the cached JWKS instead of a network
  // round trip to the auth server on every single request — see the same
  // swap (and the measurement behind it) in get-session-context.ts. This
  // runs on every matched route, so it was the single most-repeated ~400ms
  // in the app.
  //
  // The JWKS itself is fetched from the auth server once per process and
  // cached (auth-js's `GLOBAL_JWKS`) — so on a cold instance's first
  // request, `getClaims()` can fail with `AuthRetryableFetchError` purely
  // because that one fetch hasn't landed yet, not because the session is
  // bad. Without this retry, that blip redirected a signed-in user to
  // /login here — the proxy's own UX shortcut (see this function's own
  // doc comment: the real authorization boundary is RLS + the server-side
  // check in get-session-context.ts) turning a network hiccup into what
  // looks exactly like being logged out.
  type ClaimsResult = Awaited<ReturnType<typeof supabase.auth.getClaims>>;
  const readClaims = async (): Promise<ClaimsResult> => {
    try {
      return await supabase.auth.getClaims();
    } catch (error) {
      // Never let an auth-library throw become a crash page: treat as signed out.
      return { data: null, error: error as ClaimsResult["error"] } as ClaimsResult;
    }
  };
  let { data: claims, error: claimsError } = await readClaims();
  for (const wait of JWT_SKEW_RETRY_DELAYS_MS) {
    if (!isAuthRetryableFetchError(claimsError)) break;
    await delay(wait);
    ({ data: claims, error: claimsError } = await readClaims());
  }
  // A dead refresh token ("Refresh Token Not Found") means the browser holds a
  // stale auth cookie. It can never recover, so drop it: otherwise every request
  // retries the refresh and fails again.
  const staleSession = isAuthApiError(claimsError) && claimsError.code === "refresh_token_not_found";
  const dropStaleCookies = (res: NextResponse) => {
    if (!staleSession) return res;
    for (const { name } of request.cookies.getAll()) {
      if (name.startsWith("sb-") && name.includes("auth-token")) res.cookies.delete(name);
    }
    return res;
  };
  const user = claims?.claims?.sub ? { id: claims.claims.sub } : null;

  const isAuthRoute =
    request.nextUrl.pathname.startsWith("/login") ||
    request.nextUrl.pathname.startsWith("/signup");
  const isProtectedRoute = request.nextUrl.pathname.startsWith("/dashboard");

  // The root URL is the public landing page. A signed-in visitor is sent
  // straight to the dashboard here, with the claims already verified above
  // (no extra render or network getUser() call); a signed-out one falls through
  // to the page. Cookies refreshed above are carried over on the redirect.
  if (request.nextUrl.pathname === "/" && user) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    const redirect = NextResponse.redirect(url);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  if (!user && isProtectedRoute) {
    const returnTo = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // A genuinely missing/expired session (as opposed to the transient
    // AuthRetryableFetchError case just retried above) landing someone back
    // on /login with zero explanation reads as "the app randomly kicked me
    // out" — this is the actual reason, so the login screen can say so.
    url.searchParams.set("reason", "session_expired");
    url.searchParams.set("returnTo", safeDashboardReturnTo(returnTo));
    return dropStaleCookies(NextResponse.redirect(url));
  }

  if (user && isAuthRoute) {
    const url = request.nextUrl.clone();
    const returnTo = safeDashboardReturnTo(request.nextUrl.searchParams.get("returnTo"));
    url.pathname = new URL(returnTo, request.nextUrl.origin).pathname;
    url.search = new URL(returnTo, request.nextUrl.origin).search;
    return NextResponse.redirect(url);
  }

  return withVisitorCookie(response);
}

export const config = {
  // API handlers enforce their own auth (session, bearer or webhook signature).
  // Only page routes needing cookie refresh/redirects enter this proxy.
  matcher: [
    "/", "/dashboard/:path*", "/login/:path*", "/signup/:path*",
    "/onboarding/:path*", "/select-workspace", "/access-disabled", "/account-deactivated",
    // Public pages: proxy only issues the visitor cookie here (no auth work).
    "/forgot-password", "/reset-password", "/terms", "/privacy", "/data-deletion",
  ],
};
