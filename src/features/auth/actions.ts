"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { isBareUsername, usernameToSyntheticEmail } from "@/core/auth/staff-login";
import { MAX, passwordField } from "@/core/validation/limits";

const signInSchema = z.object({
  // A username or an email address — resolved to one or the other below.
  email: z.string().trim().min(1, "Enter your email or username.").max(MAX.email, "That isn't a valid sign-in."),
  password: passwordField("Enter your password.", 1),
});

export type SignInState = {
  error: string | null;
  /** Echoed back so a failed attempt doesn't wipe what was typed (audit
   * L-7). Never the password — only the identifier, which the browser is
   * autofilling anyway. */
  email?: string;
};

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    const submitted = formData.get("email");
    return {
      error: parsed.error.issues[0]?.message ?? "Check your details and try again.",
      email: typeof submitted === "string" ? submitted : undefined,
    };
  }

  // Owner-provisioned staff/trainer logins (dashboard/staff/actions.ts)
  // sign in with a plain username rather than a real email — expand it to
  // the synthetic address that account was actually created with.
  const identifier = parsed.data.email.trim();
  const email = isBareUsername(identifier) ? usernameToSyntheticEmail(identifier) : identifier;

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password: parsed.data.password });

  if (error) {
    return { error: "That email or password doesn't match an account.", email: identifier };
  }

  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

const resetPasswordSchema = z
  .object({
    password: passwordField("Use at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((val) => val.password === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type ResetPasswordState = { error: string | null };

/**
 * Sets a new password for whoever's session this is. Only reachable with a
 * real session — src/app/reset-password/page.tsx (the only caller) already
 * checks for one and redirects to /forgot-password otherwise. That session
 * comes from /auth/confirm redeeming a "recovery" token_hash, which
 * verifyOtp() turns into a full sign-in the same way clicking any other
 * confirmation link in this app does — so, same as setInitialPassword()
 * (src/features/onboarding/actions.ts) for the owner-provisioned-login
 * case, this is just supabase.auth.updateUser({ password }), no separate
 * re-authentication step needed.
 */
export async function resetPassword(
  _prev: ResetPasswordState,
  formData: FormData,
): Promise<ResetPasswordState> {
  const parsed = resetPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: "This link has expired. Request a new one from the sign-in page." };
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return { error: "Couldn't update your password right now. Try again shortly." };
  }

  redirect("/dashboard");
}
