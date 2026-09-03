"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { slugify } from "@/core/text/slugify";

const finishSignupSchema = z.object({
  firstName: z.string().trim().min(1, "Enter your first name."),
  lastName: z.string().trim().nullish(),
  gymName: z.string().trim().min(1, "Name your gym."),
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
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const ownerName =
    typeof user?.user_metadata?.pending_owner_name === "string"
      ? user.user_metadata.pending_owner_name
      : null;
  const ownerPhone =
    typeof user?.user_metadata?.pending_owner_phone === "string"
      ? user.user_metadata.pending_owner_phone
      : null;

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
      p_owner_name: ownerName,
      p_owner_phone: ownerPhone,
    });

    if (!error) {
      redirect("/dashboard");
    }

    if (error.code !== "23505") {
      return { error: error.message };
    }
  }

  return { error: "Couldn't create your gym — try again." };
}
