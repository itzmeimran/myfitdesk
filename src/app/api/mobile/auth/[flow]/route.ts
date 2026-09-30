import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextResponse } from "next/server";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { requestPasswordReset } from "@/app/forgot-password/actions";
import { resendConfirmationEmail, signUpForGym } from "@/app/signup/actions";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function response(result: unknown, status = 200) {
  return NextResponse.json(result, { status, headers: NO_STORE });
}

function stringField(body: Record<string, unknown>, key: string): string {
  return typeof body[key] === "string" ? body[key] : "";
}

/** Signed-out Android auth transport. The existing web actions remain the
 * only business logic: their validation, rate limits, anti-enumeration and
 * branded email delivery all apply unchanged. */
async function handlePOST(request: Request, { params }: { params: Promise<{ flow: string }> }) {
  let body: Record<string, unknown>;
  try {
    const input = await request.json();
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("bad body");
    body = input as Record<string, unknown>;
  } catch {
    return response({ error: "Check the form and try again." }, 400);
  }

  const { flow } = await params;
  const form = new FormData();
  form.append("client", "android");

  try {
    if (flow === "signup") {
      for (const key of ["firstName", "lastName", "phone", "email", "password", "confirmPassword", "termsAccepted"] as const) {
        form.append(key, stringField(body, key));
      }
      return response(await signUpForGym({ error: null, needsEmailConfirmation: false, email: null }, form));
    }
    if (flow === "resend-confirmation") {
      form.append("email", stringField(body, "email"));
      return response(await resendConfirmationEmail({ error: null, resent: false }, form));
    }
    if (flow === "forgot-password") {
      form.append("email", stringField(body, "email"));
      return response(await requestPasswordReset({ error: null, sent: false }, form));
    }
    return response({ error: "Unknown authentication flow." }, 404);
  } catch (err) {
    // A deployment with email confirmation disabled can make signup redirect
    // immediately. The account exists; Android can sign in with the password.
    if (isRedirectError(err) && flow === "signup") {
      return response({ error: null, needsEmailConfirmation: false, email: stringField(body, "email") });
    }
    console.error(`mobile auth ${flow} failed`, err);
    return response({ error: "Something went wrong. Try again." }, 500);
  }
}


export const POST = withApiMonitoring(handlePOST);
