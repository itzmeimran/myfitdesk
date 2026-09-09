"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { planLimitError } from "@/features/billing/limits";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";
import { resolveOrigin } from "@/core/http/resolve-origin";
import { isValidUsername, usernameToSyntheticEmail } from "@/core/auth/staff-login";
import { displayName } from "@/core/text/display-name";
import { isEmailConfigured } from "@/features/email/transporter";
import { sendSystemEmail } from "@/features/email/system-email";
import { inviteEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { MAX, emailField, lineField, nameField } from "@/core/validation/limits";

// This file lives outside src/features/** on purpose: sending an invite
// needs supabase.auth.admin.inviteUserByEmail, which needs the service-role
// key. features/** is lint-blocked from importing that client so that every
// feature mutation stays governed by RLS — this is the "admin scripts /
// webhook handlers / signup RPC" carve-out (see eslint.config.mjs).

const inviteStaffSchema = z.object({
  email: emailField().toLowerCase(),
  role: z.enum(["owner", "staff", "trainer"]),
  // .nullish(): the branchId <select> only renders for role="staff"/"trainer",
  // so FormData.get() returns null (not undefined) when role="owner" is picked.
  branchId: z.string().uuid().nullish().or(z.literal("")),
});

/**
 * `values` echoes back what was submitted. React resets an uncontrolled field
 * once a form Action completes, so a rejected invite emptied the email box the
 * owner had just typed — the same problem the login form's `state.email` fixes.
 */
export type InviteStaffState = { error: string | null; values?: { email: string } };

export async function inviteStaff(
  _prev: InviteStaffState,
  formData: FormData,
): Promise<InviteStaffState> {
  const submittedEmail = typeof formData.get("email") === "string" ? (formData.get("email") as string) : "";
  const submitted = { email: submittedEmail };
  const parsed = inviteStaffSchema.safeParse({
    email: formData.get("email"),
    role: formData.get("role"),
    branchId: formData.get("branchId"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again.", values: submitted };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError, values: submitted };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can invite staff.", values: submitted };
  }

  const branchId = parsed.data.role !== "owner" ? parsed.data.branchId || null : null;
  if (parsed.data.role !== "owner" && !branchId) {
    return { error: "Pick a branch for this person.", values: submitted };
  }
  if (branchId && !ctx.branches.some((b) => b.id === branchId && b.status === "active")) {
    return { error: "That branch doesn't belong to this organization, or has been archived.", values: submitted };
  }

  const supabase = await createClient();

  if (parsed.data.role !== "owner") {
    const limitError = await planLimitError(supabase, ctx, "staff");
    if (limitError) return { error: limitError, values: submitted };
  }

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
      return { error: "There's already a pending invitation for this email.", values: submitted };
    }
    return { error: `Couldn't create this invitation: ${insertError.message}`, values: submitted };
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
      return { error: `Couldn't create this invitation: ${linkError.message}`, values: submitted };
    }

    const confirmationUrl = `${await resolveOrigin()}/auth/confirm?token_hash=${encodeURIComponent(
      data.properties.hashed_token,
    )}&type=invite&next=${encodeURIComponent("/invite/accept")}`;

    const { subject, html, text } = inviteEmail({
      gymName: ctx.organization.name,
      role: parsed.data.role,
      invitedByName,
      confirmationUrl,
      gymInfo: gymContactInfoFromOrg(ctx.organization),
    });
    const sendResult = await sendSystemEmail({ to: parsed.data.email, subject, html, text });

    if (!sendResult.ok) {
      await supabase
        .from("staff_invitations")
        .delete()
        .eq("organization_id", ctx.organization.id)
        .eq("email", parsed.data.email)
        .eq("status", "pending");
      return { error: `Couldn't send the invite email: ${sendResult.error}`, values: submitted };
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
      return { error: `Couldn't send the invite email: ${inviteError.message}`, values: submitted };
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
  firstName: nameField("Enter their first name."),
  lastName: lineField(MAX.name).nullish(),
  role: z.enum(["staff", "trainer"]),
  branchId: z.string().uuid("Pick a branch."),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Username needs at least 3 characters.")
    .max(MAX.username, `Username can be at most ${MAX.username} characters.`)
    .refine(isValidUsername, "Use only lowercase letters, numbers, dots, underscores or hyphens."),
});

/**
 * `values` echoes back what was submitted. React resets an uncontrolled field
 * once a form Action completes, so a rejected create (a taken username, most
 * often) emptied the first name, last name and username the owner had just
 * typed, making them retype all three to fix one.
 */
export type CreateStaffLoginState = {
  error: string | null;
  created: { username: string; password: string; role: "staff" | "trainer" } | null;
  values?: { firstName: string; lastName: string; username: string };
};

/** Readable temp password: avoids visually-ambiguous characters (0/O, 1/l/I)
 * since this is relayed verbally or copied off a screen, not autofilled.
 *
 * Drawn from `crypto.randomInt`, not `Math.random()` (audit finding M-8).
 * Math.random is a fast non-cryptographic PRNG whose internal state can be
 * recovered from a handful of outputs, and these are real account
 * credentials for a login that can read a gym's member list — an owner
 * creating two staff logins in a row would leak enough to predict the next.
 * `randomInt` also rejects modulo bias rather than skewing towards the
 * front of the alphabet, which a `% alphabet.length` would.
 *
 * 10 characters from a 31-character alphabet is ~49 bits, which is ample
 * for a credential that must be changed on first sign-in
 * (must_change_password) and is never the long-term password. */
function generateTempPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 10; i++) {
    out += alphabet[randomInt(alphabet.length)];
  }
  return out;
}

export async function createStaffLogin(
  _prev: CreateStaffLoginState,
  formData: FormData,
): Promise<CreateStaffLoginState> {
  const asText = (v: FormDataEntryValue | null) => (typeof v === "string" ? v : "");
  const submitted = {
    firstName: asText(formData.get("firstName")),
    lastName: asText(formData.get("lastName")),
    username: asText(formData.get("username")),
  };
  const parsed = createStaffLoginSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    role: formData.get("role"),
    branchId: formData.get("branchId"),
    username: formData.get("username"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again.", created: null, values: submitted };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError, created: null, values: submitted };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can create a staff login.", created: null, values: submitted };
  }
  if (!ctx.branches.some((b) => b.id === parsed.data.branchId && b.status === "active")) {
    return { error: "That branch doesn't belong to this organization, or has been archived.", created: null, values: submitted };
  }

  const supabase = await createClient();
  const limitError = await planLimitError(supabase, ctx, "staff");
  if (limitError) return { error: limitError, created: null, values: submitted };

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
      return { error: "That username is already taken.", created: null, values: submitted };
    }
    return { error: `Couldn't create this login: ${createError?.message ?? "unknown error"}`, created: null, values: submitted };
  }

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
      return { error: "That username is already taken.", created: null, values: submitted };
    }
    return { error: `Couldn't finish creating this login: ${membershipError.message}`, created: null, values: submitted };
  }

  revalidatePath("/dashboard/staff");
  return {
    error: null,
    created: { username: parsed.data.username, password, role: parsed.data.role },
  };
}

/**
 * Removes an already-accepted staff/trainer's access outright — the gap
 * flagged in CLAUDE.md's staff invites section: only a *pending
 * invitation* could be revoked before this, with no way to take access
 * away from someone who'd already accepted. Hard-deletes the
 * staff_memberships row (RLS already allows this: staff_memberships_write_owner
 * is `for all`, i.e. it already covers delete, not just update — this
 * action was the only missing piece). Safe against history: nothing else
 * has an `on delete restrict` FK to staff_memberships — payments.recorded_by/
 * confirmed_by reference auth.users directly, and member_subscriptions.trainer_id
 * is `on delete set null`.
 */
export async function removeStaffMember(formData: FormData): Promise<void> {
  const membershipId = z.string().uuid().parse(formData.get("membershipId"));
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can remove someone's access.");
  }

  const supabase = await createClient();
  const { data: target, error: loadError } = await supabase
    .from("staff_memberships")
    .select("id, user_id, role")
    .eq("organization_id", ctx.organization.id)
    .eq("id", membershipId)
    .maybeSingle();

  if (loadError || !target) {
    throw new Error("Couldn't find this person.");
  }
  if (target.user_id === ctx.userId) {
    throw new Error("You can't remove your own access — ask another owner, or delete your account from Settings instead.");
  }

  if (target.role === "owner") {
    const { count, error: countError } = await supabase
      .from("staff_memberships")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", ctx.organization.id)
      .eq("role", "owner")
      .neq("id", membershipId);
    if (countError) {
      throw new Error(`Couldn't check the remaining owners: ${countError.message}`);
    }
    if (!count) {
      throw new Error("Can't remove the only owner — promote someone else first.");
    }
  }

  const { error } = await supabase
    .from("staff_memberships")
    .delete()
    .eq("organization_id", ctx.organization.id)
    .eq("id", membershipId);

  if (error) {
    throw new Error(`Couldn't remove this person: ${error.message}`);
  }

  revalidatePath("/dashboard/staff");
}

const updateStaffMemberSchema = z.object({
  membershipId: z.string().uuid(),
  role: z.enum(["owner", "staff", "trainer"]),
  // .nullish(): the branchId <select> only renders for role="staff"/"trainer",
  // same FormData.get()-returns-null-not-undefined reasoning as inviteStaff.
  branchId: z.string().uuid().nullish().or(z.literal("")),
});

export type UpdateStaffMemberState = { error: string | null; ok?: boolean };

/**
 * Changes an existing staff/trainer/owner's role and/or branch — the
 * counterpart to removeStaffMember above, so an owner can correct a
 * mis-set role or move someone to a different branch without removing and
 * re-inviting them. Same last-owner and "not yourself" guards as
 * removeStaffMember, for the same reason: this could otherwise strand the
 * org with no owner, or let someone accidentally lock themselves out.
 */
export async function updateStaffMember(
  _prev: UpdateStaffMemberState,
  formData: FormData,
): Promise<UpdateStaffMemberState> {
  const parsed = updateStaffMemberSchema.safeParse({
    membershipId: formData.get("membershipId"),
    role: formData.get("role"),
    branchId: formData.get("branchId"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can edit someone's role." };
  }

  const supabase = await createClient();
  const { data: target, error: loadError } = await supabase
    .from("staff_memberships")
    .select("id, user_id, role, branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.membershipId)
    .maybeSingle();

  if (loadError || !target) {
    return { error: "Couldn't find this person." };
  }
  if (target.user_id === ctx.userId) {
    return { error: "You can't change your own role — ask another owner to do it." };
  }

  if (target.role === "owner" && parsed.data.role !== "owner") {
    const { count, error: countError } = await supabase
      .from("staff_memberships")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", ctx.organization.id)
      .eq("role", "owner")
      .neq("id", parsed.data.membershipId);
    if (countError) {
      return { error: `Couldn't check the remaining owners: ${countError.message}` };
    }
    if (!count) {
      return { error: "Can't demote the only owner — promote someone else first." };
    }
  }

  const branchId = parsed.data.role === "owner" ? null : parsed.data.branchId || null;
  if (parsed.data.role !== "owner" && !branchId) {
    return { error: "Pick a branch for this role." };
  }
  // Allow keeping this person's existing branch even if it's since been
  // archived (matches the Roles page's own EditStaffMemberSheet options —
  // see the comment there), but any *new* branch must be active.
  if (branchId && branchId !== target.branch_id && !ctx.branches.some((b) => b.id === branchId && b.status === "active")) {
    return { error: "That branch doesn't belong to this organization, or has been archived." };
  }

  const { error } = await supabase
    .from("staff_memberships")
    .update({ role: parsed.data.role, branch_id: branchId })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.membershipId);

  if (error) {
    return { error: `Couldn't update this person: ${error.message}` };
  }

  revalidatePath("/dashboard/staff");
  return { error: null, ok: true };
}

export type ResetStaffLoginPasswordState = {
  error: string | null;
  reset: { username: string; password: string } | null;
};

/**
 * An owner-provisioned username login (createStaffLogin above) has no
 * real email or phone this app can send a reset link to — the forgot-
 * password flow's `.email()` validation already rejects a bare username,
 * so there's no self-service path for someone who's forgotten it. This is
 * the practical alternative: an owner generates a fresh temp password the
 * same way createStaffLogin does, shown once, and the account is marked
 * must_change_password again so the next sign-in forces a real one.
 */
export async function resetStaffLoginPassword(
  _prev: ResetStaffLoginPasswordState,
  formData: FormData,
): Promise<ResetStaffLoginPasswordState> {
  const membershipId = z.string().uuid().parse(formData.get("membershipId"));
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can reset someone's password.", reset: null };
  }

  const supabase = await createClient();
  const { data: target, error: loadError } = await supabase
    .from("staff_memberships")
    .select("user_id, username")
    .eq("organization_id", ctx.organization.id)
    .eq("id", membershipId)
    .maybeSingle();

  if (loadError || !target) {
    return { error: "Couldn't find this person.", reset: null };
  }
  if (!target.username) {
    return {
      error: "This person signs in with their own email — they can use \"Forgot password?\" on the sign-in page instead.",
      reset: null,
    };
  }

  const password = generateTempPassword();
  const serviceClient = createServiceClient();
  const { error: updateError } = await serviceClient.auth.admin.updateUserById(target.user_id, { password });
  if (updateError) {
    return { error: `Couldn't reset this password: ${updateError.message}`, reset: null };
  }

  const { error: membershipError } = await supabase
    .from("staff_memberships")
    .update({ must_change_password: true })
    .eq("organization_id", ctx.organization.id)
    .eq("id", membershipId);
  if (membershipError) {
    return { error: `Password was reset, but couldn't flag it for change: ${membershipError.message}`, reset: null };
  }

  return { error: null, reset: { username: target.username, password } };
}
