"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { checkRateLimit } from "@/core/rate-limit";
import { toE164 } from "@/core/phone/normalize";
import { isEmailConfigured } from "@/features/email/transporter";
import {
  findSignupUser,
  issueSignupOtp,
  verifySignupOtp,
  type SignupOtpTiming,
} from "@/core/auth/signup-email-otp";
import { MAX, emailField, lineField, nameField, passwordField } from "@/core/validation/limits";

// Lives outside src/features/** because it needs the service-role client
// (creating the user and the email code), same as dashboard/staff/actions.ts.
//
// Signup verification is a 6-digit code emailed through our own Resend
// pipeline (core/auth/signup-email-otp.ts, migration 0165): valid 15
// minutes, a new one allowed 5 minutes after the last, and a new code
// replaces the old one. When Resend isn't configured on a deployment we
// fall back to Supabase's own signUp() + confirmation link, so signup still
// works there, just without the code.

const signUpSchema = z
  .object({
    firstName: nameField("Enter your first name."),
    lastName: lineField(MAX.name).nullish(),
    // Gym name is asked exactly once, on the Gym Setup screen — see
    // FinishSignupForm. Asking it here too was the same field twice.
    phone: lineField(MAX.phone).nullish(),
    email: emailField().toLowerCase(),
    password: passwordField("Use at least 8 characters."),
    confirmPassword: z.string().max(MAX.password),
    termsAccepted: z.literal("on", { message: "Accept the Terms of Service and Privacy Policy to continue." }),
  })
  .refine((val) => val.password === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type SignUpState = {
  error: string | null;
  needsEmailConfirmation: boolean;
  /** The address being verified, carried into the verify screen. */
  email: string | null;
  /** "otp": enter the emailed code. "link": the no-Resend fallback. */
  verification?: "otp" | "link";
  /** When the next code may be requested, and when this one expires. */
  resendAvailableAt?: string | null;
  expiresAt?: string | null;
  notice?: string | null;
};

const fail = (error: string): SignUpState => ({ error, needsEmailConfirmation: false, email: null });

function otpState(email: string, timing: SignupOtpTiming | null, extra: Partial<SignUpState> = {}): SignUpState {
  return {
    error: null,
    needsEmailConfirmation: true,
    email,
    verification: "otp",
    resendAvailableAt: timing?.resendAvailableAt ?? null,
    expiresAt: timing?.expiresAt ?? null,
    notice: null,
    ...extra,
  };
}

export async function signUpForGym(_prev: SignUpState, formData: FormData): Promise<SignUpState> {
  const mobile = formData.get("client") === "android";
  const parsed = signUpSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    phone: formData.get("phone"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    termsAccepted: formData.get("termsAccepted"),
  });

  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form and try again.");

  if (!(await checkRateLimit(`signup:${parsed.data.email}`, 5, 15 * 60 * 1000))) {
    return fail("Too many requests. Wait a few minutes and try again.");
  }

  let ownerPhone: string | null = null;
  const trimmedPhone = parsed.data.phone?.trim();
  if (trimmedPhone) {
    ownerPhone = toE164(trimmedPhone);
    if (!ownerPhone) return fail("Enter a valid phone number.");
  }

  const userMetadata = {
    pending_first_name: parsed.data.firstName,
    pending_last_name: parsed.data.lastName?.trim() || null,
    pending_owner_phone: ownerPhone,
  };
  const email = parsed.data.email;

  if (!isEmailConfigured()) {
    // No Resend SMTP on this deployment — fall back to Supabase's own
    // signup email with a link (unbranded, but the account isn't stranded).
    const origin = await resolveOrigin();
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password: parsed.data.password,
      options: {
        data: userMetadata,
        emailRedirectTo: mobile ? "myfitdesk://auth/confirm?next=finish-signup" : `${origin}/auth/callback?next=/onboarding/finish`,
      },
    });
    if (error) return fail(error.message);
    if (data.session) redirect("/onboarding/finish");
    return { error: null, needsEmailConfirmation: true, email, verification: "link" };
  }

  const existing = await findSignupUser(email);
  if (existing?.confirmed) {
    return fail("An account with this email already exists. Sign in instead, or reset your password.");
  }

  let userId: string;
  let notice: string | null = null;
  if (existing) {
    // Registered earlier but never verified. The password they set then
    // stays: replacing it here would let anyone who knows the address set
    // the password of an account the real owner later verifies.
    userId = existing.userId;
    notice = "This email is already registered and waiting for verification. Your original password still applies.";
  } else {
    const service = createServiceClient();
    const { data, error } = await service.auth.admin.createUser({
      email,
      password: parsed.data.password,
      email_confirm: false,
      user_metadata: userMetadata,
    });
    if (error || !data.user) return fail(error?.message ?? "Couldn't create your account. Try again.");
    userId = data.user.id;
  }

  const issued = await issueSignupOtp(userId, email);
  if (issued.status === "failed") {
    return otpState(email, null, { error: `${issued.error} Use "Resend code" to try again.`, notice });
  }
  if (issued.status === "cooldown") {
    return otpState(email, issued.timing, {
      notice: notice ?? "We sent you a code a few minutes ago. Enter it below, or request a new one when the timer ends.",
    });
  }
  return otpState(email, issued.timing, { notice });
}

const emailOnlySchema = z.object({ email: emailField().toLowerCase() });

export type ResendConfirmationState = {
  error: string | null;
  resent: boolean;
  resendAvailableAt?: string | null;
  expiresAt?: string | null;
};

/** Sends a new code (replacing the old one) once the 5-minute cooldown has
 * passed. The cooldown is enforced in the database; the response always
 * carries the real next-allowed time so the screen's timer stays honest. */
export async function resendConfirmationEmail(
  _prev: ResendConfirmationState,
  formData: FormData,
): Promise<ResendConfirmationState> {
  const mobile = formData.get("client") === "android";
  const parsed = emailOnlySchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter a valid email.", resent: false };
  }

  if (!(await checkRateLimit(`resend-confirmation:${parsed.data.email}`, 6, 60 * 60 * 1000))) {
    return { error: "Too many requests. Wait a few minutes and try again.", resent: false };
  }

  if (!isEmailConfigured()) {
    const origin = await resolveOrigin();
    const supabase = await createClient();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: parsed.data.email,
      options: {
        emailRedirectTo: mobile ? "myfitdesk://auth/confirm?next=finish-signup" : `${origin}/auth/callback?next=/onboarding/finish`,
      },
    });
    if (error) return { error: error.message, resent: false };
    return { error: null, resent: true };
  }

  const user = await findSignupUser(parsed.data.email);
  if (!user || user.confirmed) {
    // Don't reveal whether an address is registered or already verified.
    const fake = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    return { error: null, resent: true, resendAvailableAt: fake, expiresAt: null };
  }

  const issued = await issueSignupOtp(user.userId, parsed.data.email);
  if (issued.status === "failed") return { error: issued.error, resent: false };
  if (issued.status === "cooldown") {
    return {
      error: "You can request a new code once the timer ends.",
      resent: false,
      ...issued.timing,
    };
  }
  return { error: null, resent: true, ...issued.timing };
}

export type VerifySignupCodeState = { error: string | null };

const verifySchema = z.object({
  email: emailField().toLowerCase(),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."),
});

/** Checks the emailed code; on success the person is signed in and moves
 * on to gym setup. */
export async function verifySignupCode(
  _prev: VerifySignupCodeState,
  formData: FormData,
): Promise<VerifySignupCodeState> {
  const parsed = verifySchema.safeParse({ email: formData.get("email"), code: formData.get("code") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter the 6-digit code." };

  if (!(await checkRateLimit(`signup-verify:${parsed.data.email}`, 10, 15 * 60 * 1000))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }

  const result = await verifySignupOtp(parsed.data.email, parsed.data.code);
  if (!result.ok) return { error: result.error };
  redirect("/onboarding/finish");
}
