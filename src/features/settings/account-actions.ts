"use server";

import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { sendEmail } from "@/features/email/email.service";
import { passwordChangedEmail } from "@/features/email/templates";

const changePasswordSchema = z
  .object({
    newPassword: z.string().min(8, "Use at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((val) => val.newPassword === val.confirmPassword, {
    message: "Passwords don't match.",
    path: ["confirmPassword"],
  });

export type ChangePasswordState = { error: string | null; ok?: boolean };

/**
 * Updates the signed-in user's own password. Uses the RLS-scoped server
 * client (operates on the caller's own session cookies via
 * supabase.auth.updateUser) — Supabase keeps the existing session valid
 * after a password change, so no separate re-authentication step is
 * needed, unlike a password *reset* flow.
 */
export async function changePassword(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const parsed = changePasswordSchema.safeParse({
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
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

const deleteAccountSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password."),
});

export type DeleteAccountState = { error: string | null; ok?: boolean };

/**
 * Marks the caller's account (or, for an owner, the whole organization) as
 * deletion-requested — a soft deactivation, not a hard delete. Verifies
 * the current password by attempting a real sign-in with it (the
 * standard way to re-confirm a password without maintaining a separate
 * hash comparison). Final permanent deletion is a manual platform-owner
 * step, per the requirement not to automate that part.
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
  if (!ctx.email) {
    return { error: "Your account has no email on file — contact support to delete it." };
  }

  const supabase = await createClient();
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: ctx.email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) {
    return { error: "That password doesn't match your account." };
  }

  if (ctx.role === "owner") {
    const { error } = await supabase
      .from("organizations")
      .update({ deletion_requested_at: new Date().toISOString() })
      .eq("id", ctx.organization.id);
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
