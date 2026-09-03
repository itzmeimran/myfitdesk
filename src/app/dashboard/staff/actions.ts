"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { isValidUsername, usernameToSyntheticEmail } from "@/core/auth/staff-login";
import { displayName } from "@/core/text/display-name";
import { isEmailConfigured } from "@/features/email/transporter";
import { sendSystemEmail } from "@/features/email/system-email";
import { inviteEmail } from "@/features/email/templates";

// This file lives outside src/features/** on purpose: sending an invite
// needs supabase.auth.admin.inviteUserByEmail, which needs the service-role
// key. features/** is lint-blocked from importing that client so that every
// feature mutation stays governed by RLS — this is the "admin scripts /
// webhook handlers / signup RPC" carve-out (see eslint.config.mjs).

const inviteStaffSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
  role: z.enum(["owner", "staff", "trainer"]),
  // .nullish(): the branchId <select> only renders for role="staff"/"trainer",
  // so FormData.get() returns null (not undefined) when role="owner" is picked.
  branchId: z.string().uuid().nullish().or(z.literal("")),
});

export type InviteStaffState = { error: string | null };

export async function inviteStaff(
  _prev: InviteStaffState,
  formData: FormData,
): Promise<InviteStaffState> {
  const parsed = inviteStaffSchema.safeParse({
    email: formData.get("email"),
    role: formData.get("role"),
    branchId: formData.get("branchId"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can invite staff." };
  }

  const branchId = parsed.data.role !== "owner" ? parsed.data.branchId || null : null;
  if (parsed.data.role !== "owner" && !branchId) {
    return { error: "Pick a branch for this person." };
  }
  if (branchId && !ctx.branches.some((b) => b.id === branchId)) {
    return { error: "That branch doesn't belong to this organization." };
  }

  const supabase = await createClient();
  const { error: insertError } = await supabase.from("staff_invitations").insert({
    organization_id: ctx.organization.id,
    organization_name_snapshot: ctx.organization.name,
    branch_id: branchId,
    email: parsed.data.email,
    role: parsed.data.role,
    invited_by: ctx.userId,
  });

  if (insertError) {
    if (insertError.code === "23505") {
      return { error: "There's already a pending invitation for this email." };
    }
    return { error: `Couldn't create this invitation: ${insertError.message}` };
  }

  const serviceClient = createServiceClient();
  const invitedByName = displayName({ firstName: ctx.firstName, lastName: ctx.lastName, email: ctx.email });

  // Supabase's own docs state PKCE isn't supported for admin-generated
  // links — inviteUserByEmail's emailed link can't complete against
  // /auth/callback (PKCE-only). So when Resend is configured, this uses the
  // same generateLink()+sendSystemEmail()+/auth/confirm pattern this app
  // already built for its own signup confirmation email (src/app/signup/
  // actions.ts) — token_hash + verifyOtp(), no PKCE code_verifier needed.
  // Falls back to inviteUserByEmail only when Resend isn't configured at
  // all (no way to send our own branded email) — that fallback still
  // carries the original PKCE risk, same documented tradeoff as signup's
  // own fallback to supabase.auth.signUp().
  if (isEmailConfigured()) {
    const redirectTo = `${await resolveOrigin()}/invite/accept`;
    const { data, error: linkError } = await serviceClient.auth.admin.generateLink({
      type: "invite",
      email: parsed.data.email,
      options: { redirectTo },
    });

    if (linkError) {
      await supabase
        .from("staff_invitations")
        .delete()
        .eq("organization_id", ctx.organization.id)
        .eq("email", parsed.data.email)
        .eq("status", "pending");
      return { error: `Couldn't create this invitation: ${linkError.message}` };
    }

    const confirmationUrl = `${await resolveOrigin()}/auth/confirm?token_hash=${encodeURIComponent(
      data.properties.hashed_token,
    )}&type=invite&next=${encodeURIComponent("/invite/accept")}`;

    const { subject, html, text } = inviteEmail({
      gymName: ctx.organization.name,
      role: parsed.data.role,
      invitedByName,
      confirmationUrl,
    });
    const sendResult = await sendSystemEmail({ to: parsed.data.email, subject, html, text });

    if (!sendResult.ok) {
      await supabase
        .from("staff_invitations")
        .delete()
        .eq("organization_id", ctx.organization.id)
        .eq("email", parsed.data.email)
        .eq("status", "pending");
      return { error: `Couldn't send the invite email: ${sendResult.error}` };
    }
  } else {
    const redirectTo = `${await resolveOrigin()}/auth/callback?next=/invite/accept`;
    const { error: inviteError } = await serviceClient.auth.admin.inviteUserByEmail(parsed.data.email, {
      redirectTo,
    });

    if (inviteError) {
      // Don't leave a tracking row behind for an invite email that never went out.
      await supabase
        .from("staff_invitations")
        .delete()
        .eq("organization_id", ctx.organization.id)
        .eq("email", parsed.data.email)
        .eq("status", "pending");
      return { error: `Couldn't send the invite email: ${inviteError.message}` };
    }
  }

  revalidatePath("/dashboard/staff");
  return { error: null };
}

export async function revokeInvitation(formData: FormData): Promise<void> {
  const invitationId = z.string().uuid().parse(formData.get("invitationId"));
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can revoke invitations.");
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("staff_invitations")
    .update({ status: "revoked", revoked_at: new Date().toISOString() })
    .eq("organization_id", ctx.organization.id)
    .eq("id", invitationId)
    .eq("status", "pending");

  if (error) {
    throw new Error(`Couldn't revoke this invitation: ${error.message}`);
  }

  revalidatePath("/dashboard/staff");
}

// ─────────────────────────────────────────────────────────────────────────
// Owner-provisioned login: staff/trainers who have no email and no SMS
// route this app can reach them through (see CLAUDE.md's onboarding
// discussion). No email is sent at all — the owner picks a username, this
// generates a temp password, creates the auth.users row directly, and
// hands both back once for the owner to relay however's convenient. The
// account is marked must_change_password so the first sign-in forces a
// real password before it can be used for anything else.

const createStaffLoginSchema = z.object({
  firstName: z.string().trim().min(1, "Enter their first name."),
  lastName: z.string().trim().nullish(),
  role: z.enum(["staff", "trainer"]),
  branchId: z.string().uuid("Pick a branch."),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Username needs at least 3 characters.")
    .max(32, "Username can be at most 32 characters.")
    .refine(isValidUsername, "Use only lowercase letters, numbers, dots, underscores or hyphens."),
});

export type CreateStaffLoginState = {
  error: string | null;
  created: { username: string; password: string; role: "staff" | "trainer" } | null;
};

/** Readable temp password: avoids visually-ambiguous characters (0/O, 1/l/I)
 * since this is relayed verbally or copied off a screen, not autofilled. */
function generateTempPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 10; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export async function createStaffLogin(
  _prev: CreateStaffLoginState,
  formData: FormData,
): Promise<CreateStaffLoginState> {
  const parsed = createStaffLoginSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    role: formData.get("role"),
    branchId: formData.get("branchId"),
    username: formData.get("username"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again.", created: null };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can create a staff login.", created: null };
  }
  if (!ctx.branches.some((b) => b.id === parsed.data.branchId)) {
    return { error: "That branch doesn't belong to this organization.", created: null };
  }

  const email = usernameToSyntheticEmail(parsed.data.username);
  const password = generateTempPassword();
  const serviceClient = createServiceClient();

  const { data: created, error: createError } = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName?.trim() || null,
    },
  });

  if (createError || !created.user) {
    if (createError?.code === "email_exists") {
      return { error: "That username is already taken.", created: null };
    }
    return { error: `Couldn't create this login: ${createError?.message ?? "unknown error"}`, created: null };
  }

  const supabase = await createClient();
  const { error: membershipError } = await supabase.from("staff_memberships").insert({
    organization_id: ctx.organization.id,
    user_id: created.user.id,
    branch_id: parsed.data.branchId,
    role: parsed.data.role,
    email,
    first_name: parsed.data.firstName,
    last_name: parsed.data.lastName?.trim() || null,
    username: parsed.data.username,
    must_change_password: true,
  });

  if (membershipError) {
    // Don't leave an orphaned auth user behind for a membership row that
    // never landed — mirrors the rollback in inviteStaff above.
    const { error: cleanupError } = await serviceClient.auth.admin.deleteUser(created.user.id);
    if (cleanupError) {
      return {
        error: `Couldn't finish creating this login (${membershipError.message}), and cleanup also failed — a login for "${parsed.data.username}" may be stranded. Contact support.`,
        created: null,
      };
    }
    if (membershipError.code === "23505") {
      return { error: "That username is already taken.", created: null };
    }
    return { error: `Couldn't finish creating this login: ${membershipError.message}`, created: null };
  }

  revalidatePath("/dashboard/staff");
  return {
    error: null,
    created: { username: parsed.data.username, password, role: parsed.data.role },
  };
}
