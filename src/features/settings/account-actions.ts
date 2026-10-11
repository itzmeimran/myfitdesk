"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { sendEmail } from "@/features/email/email.service";
import { passwordChangedEmail } from "@/features/email/templates";
import { MAX, lineField, nameField, passwordField } from "@/core/validation/limits";
import { verifySettingsPassword } from "./verify-password";

const updateOwnerNameSchema = z.object({
  firstName: nameField("Enter your name."),
  lastName: lineField(MAX.name).nullish(),
});

export type UpdateOwnerNameState = { error: string | null; ok?: boolean };

/**
 * P4.7 — Settings had no way to edit the owner's own name after signup or
 * invite-accept ever set it once (staff_memberships.first_name/last_name,
 * migration 0008). It's shown all over the app (the dashboard greeting,
 * the sidebar footer, "Collected by" on receipts) but was permanently
 * whatever was typed at account creation.
 *
 * Owner-only by design (matches the requirement's own naming) and uses the
 * plain RLS-scoped client rather than a service-role/RPC path: unlike a
 * staff member editing their own row, `staff_memberships_write_owner`'s
 * `app.is_owner(organization_id)` check already lets an owner update *any*
 * row in their org, including their own, so no RLS gap needs a carve-out
 * here the way `request_own_staff_deletion`'s RPC does for staff.
 */
export async function updateOwnerName(
  _prev: UpdateOwnerNameState,
  formData: FormData,
): Promise<UpdateOwnerNameState> {
  const parsed = updateOwnerNameSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can edit this." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("staff_memberships")
    .update({
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName?.trim() || null,
    })
    .eq("user_id", ctx.userId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't save your name: ${error.message}` };
  }

  // "layout" so the sidebar footer and dashboard greeting — both read from
  // getSessionContext in the layout/pages above Settings — pick up the new
  // name on the very next navigation, not just this page.
  revalidatePath("/dashboard", "layout");

  return { error: null, ok: true };
}

const changePasswordSchema = z
  .object({
    currentPassword: passwordField("Enter your current password.", 1),
    newPassword: passwordField("Use at least 8 characters."),
    confirmPassword: z.string().max(MAX.password),
  })
  .refine((val) => val.newPassword === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type ChangePasswordState = { error: string | null; ok?: boolean };

/**
 * Updates the signed-in user's own password. Uses the RLS-scoped server
 * client after verifying the current password in an isolated auth client.
 * Verification must not replace the session whose password we update.
 */
export async function changePassword(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const verificationError = await verifySettingsPassword(ctx.userId, ctx.email, parsed.data.currentPassword);
  if (verificationError) return { error: verificationError };
  const supabase = await createClient();

  const { error } = await supabase.auth.updateUser({ password: parsed.data.newPassword });
  if (error) {
    return { error: "Couldn't update your password right now. Try again shortly." };
  }

  if (ctx.email) {
    const { subject, html, text } = passwordChangedEmail({ gymName: ctx.organization.name });
    await sendEmail({
      to: ctx.email,
      subject,
      html,
      text,
      organizationId: ctx.organization.id,
      emailType: "gym_owner_notification",
    });
  }

  return { error: null, ok: true };
}

export async function signOutOtherDevices(): Promise<{ error: string | null }> {
  await getSessionContext();
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "others" });
  return { error: error ? "Couldn't sign out other devices. Try again shortly." : null };
}

const deleteAccountSchema = z.object({
  currentPassword: passwordField("Enter your current password.", 1),
});

export type DeleteAccountState = { error: string | null; ok?: boolean };

/**
 * Marks the caller's account (or, for an owner, the whole organization) as
 * deletion-requested — a soft deactivation, not a hard delete. Verifies
 * the current password by attempting a real sign-in with it (the
 * standard way to re-confirm a password without maintaining a separate
 * hash comparison). Shared admin migration 1027 schedules organization
 * cleanup after 7 days; individual staff deletion remains a separate flow.
 */
export async function requestAccountDeletion(
  _prev: DeleteAccountState,
  formData: FormData,
): Promise<DeleteAccountState> {
  const parsed = deleteAccountSchema.safeParse({ currentPassword: formData.get("currentPassword") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter your current password." };
  }

  const ctx = await getSessionContext();
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || user?.id !== ctx.userId) return { error: "Sign in again before requesting deletion." };
  // Auth can have an internal login email for phone-enrolled owners or staff.
  // Verify that identifier in an isolated client; ctx.email is contact-only.
  const verifyError = await verifySettingsPassword(ctx.userId, user.email ?? null, parsed.data.currentPassword);
  if (verifyError) {
    return { error: verifyError };
  }

  if (ctx.role === "owner") {
    const { error } = await supabase
      .from("organizations")
      .update({ deletion_requested_at: new Date().toISOString() })
      .eq("id", ctx.organization.id)
      .select("id")
      .single();
    if (error) {
      return { error: `Couldn't process this request: ${error.message}` };
    }
  } else {
    // staff_memberships has no "update your own row" RLS policy (only the
    // owner-scoped one) — a bare update here silently matches zero rows
    // instead of erroring. Use the narrow SECURITY DEFINER RPC instead
    // (migration 0019), same pattern as clear_must_change_password (0012).
    const { error } = await supabase.rpc("request_own_staff_deletion");
    if (error) {
      return { error: `Couldn't process this request: ${error.message}` };
    }
  }

  // Deliberately doesn't sign out here — /account-deactivated (which
  // getSessionContext now sends every request to while this flag is set)
  // needs a still-authenticated session to offer its "cancel this
  // request" action (migration 0022). Signing out is that page's own
  // explicit button now, not an automatic side effect of requesting
  // deletion.
  return { error: null, ok: true };
}
