"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { isBareUsername, usernameToSyntheticEmail } from "@/core/auth/staff-login";

const signInSchema = z.object({
  email: z.string().min(1, "Enter your email or username."),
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

  // Owner-provisioned staff/trainer logins (dashboard/staff/actions.ts)
  // sign in with a plain username rather than a real email — expand it to
  // the synthetic address that account was actually created with.
  const identifier = parsed.data.email.trim();
  const email = isBareUsername(identifier) ? usernameToSyntheticEmail(identifier) : identifier;

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password: parsed.data.password });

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
