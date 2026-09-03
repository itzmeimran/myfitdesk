"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
<<<<<<< Updated upstream
=======
import { resolveOrigin } from "@/core/http/resolve-origin";
import { toE164 } from "@/core/phone/normalize";
>>>>>>> Stashed changes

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
<<<<<<< Updated upstream
=======

const signUpSchema = z
  .object({
    gymName: z.string().trim().min(1, "Name your gym."),
    ownerName: z.string().trim().min(1, "Enter your name."),
    phone: z.string().trim().optional(),
    email: z.string().trim().toLowerCase().email("Enter a valid email."),
    password: z.string().min(8, "Use at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((val) => val.password === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type SignUpState = { error: string | null; needsEmailConfirmation: boolean };

// Just creates the auth.users row (an ordinary, unprivileged signUp — RLS
// isn't even in play here). The organization/gym/branch don't exist yet;
// that happens in /onboarding/finish once there's a session, via the
// complete_gym_signup RPC (see supabase/migrations/0004_gym_signup.sql).
export async function signUpForGym(
  _prev: SignUpState,
  formData: FormData,
): Promise<SignUpState> {
  const parsed = signUpSchema.safeParse({
    gymName: formData.get("gymName"),
    ownerName: formData.get("ownerName"),
    phone: formData.get("phone"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Check the form and try again.",
      needsEmailConfirmation: false,
    };
  }

  let ownerPhone: string | null = null;
  if (parsed.data.phone) {
    ownerPhone = toE164(parsed.data.phone);
    if (!ownerPhone) {
      return { error: "Enter a valid phone number.", needsEmailConfirmation: false };
    }
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Carries the gym name and owner identity across the
      // email-confirmation gap — read back from user_metadata on
      // /onboarding/finish, works from any device.
      data: {
        pending_gym_name: parsed.data.gymName,
        pending_owner_name: parsed.data.ownerName,
        pending_owner_phone: ownerPhone,
      },
      emailRedirectTo: `${await resolveOrigin()}/auth/callback?next=/onboarding/finish`,
    },
  });

  if (error) {
    return { error: error.message, needsEmailConfirmation: false };
  }

  if (data.session) {
    redirect("/onboarding/finish");
  }

  // No session means the project requires email confirmation first.
  return { error: null, needsEmailConfirmation: true };
}
>>>>>>> Stashed changes
