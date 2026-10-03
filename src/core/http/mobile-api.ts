import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
// Not re-exported from `next/navigation`; these are the helpers Next's own
// redirect handling uses, so they track any change to the redirect format.
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { runWithBearerToken } from "@/core/auth/bearer-session";
import { createClient } from "@/core/db/server-client";

/**
 * Shared plumbing for `/api/mobile/*` — the Android app's way into the same
 * server actions the web calls (see core/auth/bearer-session.ts).
 *
 * Responses are always JSON, never a redirect or an HTML error page:
 *   200 { result, redirectTo? }  — the action ran; `result` is what it returned
 *   4xx/5xx { error, code }      — it didn't, or it threw
 *
 * Cookies are never consulted here. A bearer token is the only credential,
 * which also means a browser can't be tricked into calling these (no ambient
 * credential to ride on), and no CORS headers are sent, so no web page can
 * read a response either.
 */

export type MobileErrorCode =
  | "unauthenticated"
  | "select_workspace"
  | "access_disabled"
  | "no_membership"
  | "must_change_password"
  | "deactivated"
  | "unknown_action"
  | "bad_request"
  | "failed"
  | "server_error";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export function mobileJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function mobileError(status: number, code: MobileErrorCode, error: string): NextResponse {
  return mobileJson({ error, code }, status);
}

/** Where getSessionContext's gates send a browser, as the app's own states. */
const SESSION_GATES: Record<string, { status: number; code: MobileErrorCode; error: string }> = {
  "/login": { status: 401, code: "unauthenticated", error: "Your session has expired. Sign in again." },
  "/onboarding/finish": { status: 403, code: "no_membership", error: "Your account isn't linked to a gym yet." },
  "/onboarding/set-password": {
    status: 403,
    code: "must_change_password",
    error: "Set a new password before continuing.",
  },
  "/select-workspace": { status: 403, code: "select_workspace", error: "Choose a workspace to continue." },
  "/access-disabled": { status: 403, code: "access_disabled", error: "Your gym has disabled this team account." },
  "/account-deactivated": { status: 403, code: "deactivated", error: "This account has been deactivated." },
};

function bearerTokenFrom(request: Request): string | null {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}

/**
 * Verifies the caller's access token, then runs `handler` with every
 * `createClient()` inside it authenticated as that user.
 */
export async function withMobileAuth(
  request: Request,
  handler: (userId: string) => Promise<Response>,
): Promise<Response> {
  const token = bearerTokenFrom(request);
  if (!token) {
    return mobileError(401, "unauthenticated", "Sign in to continue.");
  }

  return runWithBearerToken(token, async () => {
    const supabase = await createClient();
    // Checked up front so a bad token is a clean 401 before any action code
    // runs, rather than depending on each action to reach getSessionContext.
    const { data, error } = await supabase.auth.getClaims(token);
    const userId = data?.claims?.sub;
    if (error || !userId) {
      return mobileError(401, "unauthenticated", "Your session has expired. Sign in again.");
    }
    return handler(userId);
  }, request.headers.get("x-myfitdesk-workspace") ?? undefined);
}

/**
 * What an action threw, as a response. `redirect()` is how actions (and
 * getSessionContext's gates) finish, so it is translated rather than
 * followed; everything else is an Error whose message the web would also
 * have shown, or a validation failure.
 */
export function responseForThrown(err: unknown, actionName: string): Response {
  if (isRedirectError(err)) {
    const path = new URL(getURLFromRedirectError(err), "http://mobile.invalid").pathname;
    const gate = SESSION_GATES[path];
    if (gate) return mobileError(gate.status, gate.code, gate.error);
    return mobileJson({ result: null, redirectTo: path });
  }

  if (err instanceof ZodError) {
    return mobileError(400, "bad_request", "Check the form and try again.");
  }

  console.error(`mobile action ${actionName} failed`, err);
  if (err instanceof Error && err.message) {
    return mobileError(422, "failed", err.message);
  }
  return mobileError(500, "server_error", "Something went wrong. Try again.");
}
