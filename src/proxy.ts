import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { publicEnv } from "@/core/config/public";
import { PERF_REQUEST_ID_HEADER, PERF_ROUTE_HEADER } from "@/core/perf/headers";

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
  const { data: claims } = await supabase.auth.getClaims();
  const user = claims?.claims?.sub ? { id: claims.claims.sub } : null;

  const isAuthRoute =
    request.nextUrl.pathname.startsWith("/login") ||
    request.nextUrl.pathname.startsWith("/signup");
  const isProtectedRoute = request.nextUrl.pathname.startsWith("/dashboard");

  if (!user && isProtectedRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user && isAuthRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp)$).*)"],
};
