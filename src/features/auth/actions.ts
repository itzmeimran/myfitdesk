"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { checkRateLimit } from "@/core/rate-limit";

const signInSchema = z.object({
  email: z.string().min(1, "Enter your email."),
  password: z.string().min(1, "Enter your password."),
});

export type SignInState = { error: string | null };

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check your details and try again." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    return { error: "That email or password doesn't match an account." };
  }

  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

const signUpSchema = z
  .object({
    firstName: z.string().trim().min(1, "Enter your first name."),
    lastName: z.string().trim().nullish(),
    gymName: z.string().trim().min(1, "Name your gym."),
    email: z.string().trim().toLowerCase().email("Enter a valid email."),
    password: z.string().min(8, "Use at least 8 characters."),
    confirmPassword: z.string(),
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

// Just creates the auth.users row (an ordinary, unprivileged signUp — RLS
// isn't even in play here). The organization/gym/branch don't exist yet;
// that happens in /onboarding/finish once there's a session, via the
// complete_gym_signup RPC (see supabase/migrations/0004_gym_signup.sql).
//
// Whether this actually requires clicking a confirmation link before
// /onboarding/finish is reachable depends on the Supabase project's
// Authentication -> Sign In / Providers -> Email -> "Confirm email" toggle
// (dashboard-only setting, see CLAUDE.md "Email verification"). With it on,
// data.session comes back null here and the UI shows "check your email".
export async function signUpForGym(
  _prev: SignUpState,
  formData: FormData,
): Promise<SignUpState> {
  const parsed = signUpSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    gymName: formData.get("gymName"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
      needsEmailConfirmation: false,
      email: null,
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Carries the name + gym name across the email-confirmation gap — read
      // back from user_metadata on /onboarding/finish, works from any device.
      data: {
        pending_gym_name: parsed.data.gymName,
        pending_first_name: parsed.data.firstName,
        pending_last_name: parsed.data.lastName?.trim() || null,
      },
      emailRedirectTo: `${await resolveOrigin()}/auth/callback?next=/onboarding/finish`,
    },
  });

  if (error) {
    return { error: error.message, needsEmailConfirmation: false, email: null };
  }

  if (data.session) {
    redirect("/onboarding/finish");
  }

  // No session means the project requires email confirmation first.
  return { error: null, needsEmailConfirmation: true, email: parsed.data.email };
}

const resendConfirmationSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
});

export type ResendConfirmationState = { error: string | null; resent: boolean };

/** Lets someone on the "check your email" screen ask for another
 * confirmation link — the email may have landed in spam, expired (links
 * expire), or never arrived. Rate-limited per email on top of whatever
 * Supabase itself enforces, since this is reachable by anyone who knows an
 * email address, signed in or not. */
export async function resendConfirmationEmail(
  _prev: ResendConfirmationState,
  formData: FormData,
): Promise<ResendConfirmationState> {
  const parsed = resendConfirmationSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter a valid email.", resent: false };
  }

  if (!checkRateLimit(`resend-confirmation:${parsed.data.email}`, 3, 10 * 60 * 1000)) {
    return { error: "Too many requests. Wait a few minutes and try again.", resent: false };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email: parsed.data.email,
    options: {
      emailRedirectTo: `${await resolveOrigin()}/auth/callback?next=/onboarding/finish`,
    },
  });

  if (error) {
    return { error: error.message, resent: false };
  }

  return { error: null, resent: true };
}
