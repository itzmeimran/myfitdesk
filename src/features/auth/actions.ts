"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { authenticatePassword, type SignInState } from "@/core/auth/password-sign-in";
import { passwordField } from "@/core/validation/limits";
import { safeDashboardReturnTo } from "@/core/auth/return-to";

export type { SignInState } from "@/core/auth/password-sign-in";

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const returnTo = safeDashboardReturnTo(formData.get("returnTo"));
  const result = await authenticatePassword({ email: formData.get("email"), password: formData.get("password") }, createClient);
  if (!result.signedIn) return result.state;
  if (result.mustChangePassword) redirect("/onboarding/set-password");
  redirect(returnTo);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  (await cookies()).delete("myfitdesk-workspace");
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
