"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { slugify } from "@/core/text/slugify";
import { toE164 } from "@/core/phone/normalize";
import { MAX, labelField, lineField, nameField, passwordField } from "@/core/validation/limits";

const finishSignupSchema = z.object({
  firstName: nameField("Enter your first name."),
  lastName: lineField(MAX.name).nullish(),
  gymName: labelField("Name your gym."),
  phone: lineField(MAX.phone).nullish(),
});

export type FinishSignupState = { error: string | null };

// Entirely RLS-scoped — the actual privileged work (creating the org, gym,
// branch and this user's owner membership) happens inside the
// complete_gym_signup SQL function, a narrowly-scoped SECURITY DEFINER RPC
// (see supabase/migrations/0004_gym_signup.sql), not the service client.
export async function completeGymSignup(
  _prev: FinishSignupState,
  formData: FormData,
): Promise<FinishSignupState> {
  const parsed = finishSignupSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    gymName: formData.get("gymName"),
    phone: formData.get("phone"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  let ownerPhone: string | null = null;
  const trimmedPhone = parsed.data.phone?.trim();
  if (trimmedPhone) {
    ownerPhone = toE164(trimmedPhone);
    if (!ownerPhone) {
      return { error: "Enter a valid phone number." };
    }
  }

  const supabase = await createClient();

  // slugify() appends a random suffix each call, so retrying on a collision
  // just needs a fresh call — no extra bookkeeping.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await supabase.rpc("complete_gym_signup", {
      p_org_name: parsed.data.gymName,
      p_org_slug: slugify(parsed.data.gymName),
      p_gym_name: parsed.data.gymName,
      p_first_name: parsed.data.firstName,
      p_last_name: parsed.data.lastName?.trim() || null,
      p_branch_name: "Main Branch",
      p_owner_phone: ownerPhone,
    });

    if (!error) {
      // Onboarding -> Select Subscription -> Payment/Trial -> Dashboard.
      // The 14-day trial already started the instant complete_gym_signup
      // created the organization row (migration 0028's
      // create_default_subscription trigger) — this next screen doesn't
      // start it, it just lets the new owner buy a package now or continue
      // on the trial they already have. Only the owner who just signed up
      // reaches this redirect; staff/trainers never call this action.
      redirect("/onboarding/subscription");
    }

    if (error.code !== "23505") {
      return { error: error.message };
    }
  }

  return { error: "Couldn't create your gym — try again." };
}

const setInitialPasswordSchema = z
  .object({
    password: passwordField("Use at least 8 characters."),
    confirmPassword: z.string().max(MAX.password),
  })
  .refine((val) => val.password === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type SetInitialPasswordState = { error: string | null };

/** For an owner-provisioned staff/trainer login (dashboard/staff/actions.ts,
 * createStaffLogin) — replaces the temp password the owner set with one
 * only this person knows, then clears must_change_password so future
 * sign-ins land straight on the dashboard. */
export async function setInitialPassword(
  _prev: SetInitialPasswordState,
  formData: FormData,
): Promise<SetInitialPasswordState> {
  const parsed = setInitialPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const supabase = await createClient();
  const { error: updateError } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (updateError) {
    return { error: updateError.message };
  }

  const { error: rpcError } = await supabase.rpc("clear_must_change_password");
  if (rpcError) {
    return { error: rpcError.message };
  }

  redirect("/dashboard");
}
