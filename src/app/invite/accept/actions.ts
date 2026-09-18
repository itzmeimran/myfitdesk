"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { MAX, lineField, nameField, passwordField } from "@/core/validation/limits";

const acceptInviteSchema = z
  .object({
    firstName: nameField("Enter your first name."),
    lastName: lineField(MAX.name).nullish(),
    password: passwordField("Use at least 8 characters."),
    confirmPassword: z.string().max(MAX.password),
  })
  .refine((val) => val.password === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type AcceptInviteState = { error: string | null };

// Entirely RLS-scoped, no service client — see the accept-flow policies in
// supabase/migrations/0002_staff_invitations.sql. An invitee can only ever
// create a staff_memberships row that matches their own pending invitation.
export async function acceptInvitation(
  _prev: AcceptInviteState,
  formData: FormData,
): Promise<AcceptInviteState> {
  const parsed = acceptInviteSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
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

  if (!user || !user.email) {
    return { error: "Your invite link has expired. Ask your gym owner to resend it." };
  }

  const { data: invitation, error: invitationError } = await supabase
    .from("staff_invitations")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (invitationError || !invitation) {
    return { error: "This invitation is no longer valid. Ask your gym owner to resend it." };
  }

  const { error: passwordError } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  if (passwordError) {
    return { error: `Couldn't set your password: ${passwordError.message}` };
  }

  const { error: membershipError } = await supabase.from("staff_memberships").insert({
    organization_id: invitation.organization_id,
    user_id: user.id,
    branch_id: invitation.branch_id,
    role: invitation.role,
    email: user.email,
    first_name: parsed.data.firstName,
    last_name: parsed.data.lastName?.trim() || null,
  });

  if (membershipError) {
    return {
      error: `Your password is set, but joining the organization failed: ${membershipError.message}. Ask your gym owner to invite you again.`,
    };
  }

  await supabase
    .from("staff_invitations")
    .update({ status: "accepted", accepted_at: new Date().toISOString() })
    .eq("id", invitation.id);

  redirect("/dashboard");
}
