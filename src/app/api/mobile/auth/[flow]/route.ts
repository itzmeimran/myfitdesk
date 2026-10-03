import { withApiMonitoring } from "@/core/perf/api-monitor";
import { NextResponse } from "next/server";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { requestPasswordReset } from "@/app/forgot-password/actions";
import { resendConfirmationEmail, signUpForGym } from "@/app/signup/actions";
import { z } from "zod";
import { authenticatePassword } from "@/core/auth/password-sign-in";
import { createMobileAuthClient } from "@/core/db/mobile-auth-client";
import { publicEnv } from "@/core/config/public";
import { toE164 } from "@/core/phone/normalize";
import { OTP_INVALID, verifyWhatsAppOtp } from "@/core/auth/whatsapp-otp";

const otpSchema = z.object({ phone: z.string().trim().min(5).max(32), otp: z.string().regex(/^\d{6}$/) });

async function sessionResponse(client: ReturnType<typeof createMobileAuthClient>) {
  const { data } = await client.auth.getSession();
  if (!data.session) return response({ error: "Couldn't sign in. Try again." }, 500);
  return response({ error: null, supabaseUrl: publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } });
}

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
    if (flow === "sign-in") {
      const client = createMobileAuthClient();
      const result = await authenticatePassword({ email: body.email, password: body.password }, async () => client);
      return result.signedIn ? sessionResponse(client) : response(result.state);
    }
    if (flow === "whatsapp-verify") {
      const parsed = otpSchema.safeParse(body);
      const phone = parsed.success ? toE164(parsed.data.phone) : null;
      if (!parsed.success || !phone) return response({ error: OTP_INVALID }, 400);
      const client = createMobileAuthClient();
      const ok = await verifyWhatsAppOtp(phone, parsed.data.otp, client);
      return ok ? sessionResponse(client) : response({ error: OTP_INVALID }, 400);
    }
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
