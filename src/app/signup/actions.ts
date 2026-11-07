"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { checkRateLimit } from "@/core/rate-limit";
import { toE164 } from "@/core/phone/normalize";
import { isEmailConfigured } from "@/features/email/transporter";
import { sendSystemEmail } from "@/features/email/system-email";
import { emailVerificationEmail } from "@/features/email/templates";
import { MAX, emailField, lineField, nameField, passwordField } from "@/core/validation/limits";

// This file lives outside src/features/** on purpose, same reason as
// dashboard/staff/actions.ts: sending our own branded confirmation email
// instead of Supabase's needs supabase.auth.admin.generateLink(), which
// needs the service-role key. features/** is lint-blocked from importing
// that client so every feature mutation stays governed by RLS.
//
// Why not just fix this in the Supabase dashboard's Auth Email Templates
// editor (the documented path in CLAUDE.md's "Email verification" section)?
// That still only re-templates the email Supabase itself sends through
// whatever SMTP it's configured with — if that's misconfigured or the
// dashboard edit isn't taking effect, the only way to guarantee this app's
// own branding is to stop asking Supabase to send this email at all and
// send it ourselves, the same way every other MyFitDesk email already goes
// out (Nodemailer over Resend SMTP, src/features/email/).
//
// The mechanism: supabase.auth.admin.generateLink({ type: "signup", ... })
// creates the user (like signUp()) and returns a token_hash instead of
// emailing anything — generateLink() never sends an email itself, by
// design, which is exactly why it's the documented Supabase pattern for
// "I want to send this email myself." We build our own confirmation URL
// from that token_hash pointing at /auth/confirm (see that route's
// comment for why it's a different route than /auth/callback), then send
// it through sendSystemEmail() with our own branded template.
//
// Falls back to the old supabase.auth.signUp() path (Supabase's own email,
// unbranded but functional) when Resend isn't configured on this
// deployment — signup should still work, just without our branding, rather
// than breaking entirely for a deployment that never set up email.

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
  /** The address a confirmation link was just sent to — carried into the
   * "check your email" screen's resend form, since SignUpState is all that
   * survives useActionState between submissions. */
  email: string | null;
};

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

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
      needsEmailConfirmation: false,
      email: null,
    };
  }

  if (!(await checkRateLimit(`signup:${parsed.data.email}`, 3, 15 * 60 * 1000))) {
    return {
      error: "Too many requests. Wait a few minutes and try again.",
      needsEmailConfirmation: false,
      email: null,
    };
  }

  let ownerPhone: string | null = null;
  const trimmedPhone = parsed.data.phone?.trim();
  if (trimmedPhone) {
    ownerPhone = toE164(trimmedPhone);
    if (!ownerPhone) {
      return { error: "Enter a valid phone number.", needsEmailConfirmation: false, email: null };
    }
  }

  const userMetadata = {
    pending_first_name: parsed.data.firstName,
    pending_last_name: parsed.data.lastName?.trim() || null,
    pending_owner_phone: ownerPhone,
  };
  const origin = await resolveOrigin();
  const redirectTo = `${origin}/onboarding/finish`;

  if (!isEmailConfigured()) {
    // No Resend SMTP on this deployment — fall back to Supabase's own
    // signup email (unbranded, but at least the account isn't stranded).
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        data: userMetadata,
        emailRedirectTo: mobile ? "myfitdesk://auth/confirm?next=finish-signup" : `${origin}/auth/callback?next=/onboarding/finish`,
      },
    });
    if (error) {
      return { error: error.message, needsEmailConfirmation: false, email: null };
    }
    if (data.session) {
      redirect("/onboarding/finish");
    }
    return { error: null, needsEmailConfirmation: true, email: parsed.data.email };
  }

  const serviceClient = createServiceClient();
  const { data, error } = await serviceClient.auth.admin.generateLink({
    type: "signup",
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: userMetadata, redirectTo },
  });

  if (error) {
    return { error: error.message, needsEmailConfirmation: false, email: null };
  }

  const confirmationUrl = mobile
    ? `myfitdesk://auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=signup&next=finish-signup`
    : `${origin}/auth/confirm?token_hash=${encodeURIComponent(
        data.properties.hashed_token,
      )}&type=signup&next=${encodeURIComponent("/onboarding/finish")}`;

  const { subject, html, text } = emailVerificationEmail({ confirmationUrl, code: data.properties.email_otp });
  const sendResult = await sendSystemEmail({ to: parsed.data.email, subject, html, text });

  if (!sendResult.ok) {
    return {
      error: `Your account was created, but the confirmation email couldn't be sent: ${sendResult.error} Use "Resend the link" once you're on the next screen.`,
      needsEmailConfirmation: true,
      email: parsed.data.email,
    };
  }

  return { error: null, needsEmailConfirmation: true, email: parsed.data.email };
}

const resendConfirmationSchema = z.object({
  email: emailField().toLowerCase(),
});

export type ResendConfirmationState = { error: string | null; resent: boolean };

/** Lets someone on the "check your email" screen ask for another
 * confirmation link — the email may have landed in spam, expired (links
 * expire), or never arrived. Rate-limited per email on top of whatever
 * Supabase itself enforces, since this is reachable by anyone who knows an
 * email address, signed in or not. Uses a "magiclink" link rather than
 * generating another "signup" link — the user (and their password) already
 * exist at this point, and magiclink needs only an email; clicking either
 * link type confirms the email address as a side effect either way. */
export async function resendConfirmationEmail(
  _prev: ResendConfirmationState,
  formData: FormData,
): Promise<ResendConfirmationState> {
  const mobile = formData.get("client") === "android";
  const parsed = resendConfirmationSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter a valid email.", resent: false };
  }

  if (!(await checkRateLimit(`resend-confirmation:${parsed.data.email}`, 3, 10 * 60 * 1000))) {
    return { error: "Too many requests. Wait a few minutes and try again.", resent: false };
  }

  const origin = await resolveOrigin();
  const redirectTo = `${origin}/onboarding/finish`;

  if (!isEmailConfigured()) {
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

  const serviceClient = createServiceClient();
  const { data, error } = await serviceClient.auth.admin.generateLink({
    type: "magiclink",
    email: parsed.data.email,
    options: { redirectTo },
  });

  if (error) {
    return { error: error.message, resent: false };
  }

  const confirmationUrl = mobile
    ? `myfitdesk://auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=magiclink&next=finish-signup`
    : `${origin}/auth/confirm?token_hash=${encodeURIComponent(
        data.properties.hashed_token,
      )}&type=magiclink&next=${encodeURIComponent("/onboarding/finish")}`;

  const { subject, html, text } = emailVerificationEmail({ confirmationUrl, code: data.properties.email_otp });
  const sendResult = await sendSystemEmail({ to: parsed.data.email, subject, html, text });

  if (!sendResult.ok) {
    return { error: sendResult.error, resent: false };
  }

  return { error: null, resent: true };
}

const verifyCodeSchema = z.object({
  email: emailField().toLowerCase(),
  code: z.string().trim().regex(/^[0-9]{6}$/, "Enter the 6-digit code."),
});

export type VerifyCodeState = { error: string | null };

/** Redeems the 6-digit code from the verification email. The same email also
 * carries the link (which the Android app still uses); either one confirms
 * the address. `verifyOtp` sets the session cookies exactly as /auth/confirm
 * does, then the owner continues to gym setup. A code from "Resend" is a
 * magiclink code (type "email"), a first one a signup code, so both are
 * tried. Rate-limited per email: six digits is guessable without it. */
export async function verifyEmailCode(_prev: VerifyCodeState, formData: FormData): Promise<VerifyCodeState> {
  const parsed = verifyCodeSchema.safeParse({ email: formData.get("email"), code: formData.get("code") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter the 6-digit code." };
  }
  if (!(await checkRateLimit(`verify-code:${parsed.data.email}`, 8, 15 * 60 * 1000))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }

  const supabase = await createClient();
  let result = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "signup" });
  if (result.error) {
    result = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "email" });
  }
  if (result.error) {
    return { error: "That code is incorrect or has expired. Check it, or resend a new one." };
  }
  redirect("/onboarding/finish");
}
