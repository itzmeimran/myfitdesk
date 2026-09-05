"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toE164 } from "@/core/phone/normalize";
import { isSmsConfigured, smsEnv } from "@/core/sms/config";
import { sendTemplateSms } from "@/core/sms/msg91";
import { sendEmail } from "@/features/email/email.service";
import { welcomeMemberEmail, gymContactInfoFromOrg } from "@/features/email/templates";
import { createMemberSchema } from "@/features/members/member-schema";
import { createNotification } from "@/features/notifications/create-notification";

export type CreateMemberState = { error: string | null; memberId?: string };

export async function createMember(
  _prev: CreateMemberState,
  formData: FormData,
): Promise<CreateMemberState> {
  const parsed = createMemberSchema.safeParse({
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    phone: formData.get("phone"),
    email: formData.get("email"),
    branchId: formData.get("branchId"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const phoneE164 = toE164(parsed.data.phone);
  if (!phoneE164) {
    return { error: "That doesn't look like a valid mobile number." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to add a member to yet." };
  }
  // A forged/unknown/archived branchId falls back to the caller's current
  // (already-active) branch, same resolution pattern as
  // getSessionContext's own ?branch= handling — a new member should never
  // be added to an archived branch.
  const branchId =
    ctx.branches.find((b) => b.id === parsed.data.branchId && b.status === "active")?.id ??
    ctx.currentBranch.id;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: branchId,
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName || null,
      phone_e164: phoneE164,
      email: parsed.data.email || null,
    })
    .select("id")
    .single();

  if (error) {
    // 23505 = unique_violation — most likely the per-org phone uniqueness constraint.
    if (error.code === "23505") {
      return { error: "A member with this phone number already exists." };
    }
    return { error: `Couldn't add this member: ${error.message}` };
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");

  const memberFullName = [parsed.data.firstName, parsed.data.lastName].filter(Boolean).join(" ");
  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId,
    type: "member_added",
    title: "New member added",
    description: memberFullName,
    entityType: "member",
    entityId: data.id,
    createdBy: ctx.userId,
  });

  if (parsed.data.email) {
    const memberName = [parsed.data.firstName, parsed.data.lastName].filter(Boolean).join(" ");
    const organizationId = ctx.organization.id;
    const gymName = ctx.organization.name;
    const email = parsed.data.email;
    const memberId = data.id;
    // Scheduled with after(): the request already returns success above —
    // this just keeps the serverless function alive long enough for the
    // send to finish, without making the member-creation request wait on
    // SMTP (Feature: don't block important requests on email).
    after(async () => {
      const { subject, html, text } = welcomeMemberEmail({
        memberName,
        gymName,
        gymInfo: gymContactInfoFromOrg(ctx.organization),
      });
      await sendEmail({ to: email, subject, html, text, organizationId, memberId, emailType: "welcome_member" });
    });
  }

  return { error: null, memberId: data.id };
}

const updateMemberSchema = z.object({
  memberId: z.string().uuid(),
  firstName: z.string().trim().min(1, "Enter a first name."),
  lastName: z.string().trim().optional(),
  phone: z.string().trim().min(1, "Enter a mobile number."),
  email: z.string().trim().email("Enter a valid email.").optional().or(z.literal("")),
});

export type UpdateMemberState = { error: string | null; ok?: boolean };

export async function updateMember(
  _prev: UpdateMemberState,
  formData: FormData,
): Promise<UpdateMemberState> {
  const parsed = updateMemberSchema.safeParse({
    memberId: formData.get("memberId"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    phone: formData.get("phone"),
    email: formData.get("email"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const phoneE164 = toE164(parsed.data.phone);
  if (!phoneE164) {
    return { error: "That doesn't look like a valid mobile number." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  // Mirrors the members_update RLS policy (app.is_owner_or_staff) — trainers
  // have read-only access to members, by design (see CLAUDE.md's roles
  // decision), so this is defense-in-depth, not the only gate.
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can edit members." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("members")
    .update({
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName || null,
      phone_e164: phoneE164,
      email: parsed.data.email || null,
    })
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    // 23505 = unique_violation — most likely the per-org phone uniqueness constraint.
    if (error.code === "23505") {
      return { error: "A member with this phone number already exists." };
    }
    return { error: `Couldn't update this member: ${error.message}` };
  }

  revalidatePath("/dashboard/members");
  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);
  revalidatePath("/dashboard");

  return { error: null, ok: true };
}

/**
 * Persists the URL after the browser has already uploaded the file directly
 * to Storage (src/core/storage/upload-member-avatar.ts) — this action only
 * writes the resulting URL onto the member row, same permission gate as
 * updateMember. Splitting it this way keeps the actual file bytes off the
 * server action's request body (Server Actions have a request-size limit
 * more suited to form fields than images).
 */
const setMemberAvatarSchema = z.object({
  memberId: z.string().uuid(),
  avatarUrl: z.string().url().nullable(),
});

export async function setMemberAvatar(memberId: string, avatarUrl: string | null): Promise<{ error: string | null }> {
  const parsed = setMemberAvatarSchema.safeParse({ memberId, avatarUrl });
  if (!parsed.success) {
    return { error: "Couldn't save this photo." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can edit members." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("members")
    .update({ avatar_url: parsed.data.avatarUrl })
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't save this photo: ${error.message}` };
  }

  revalidatePath("/dashboard/members");
  revalidatePath(`/dashboard/members/${parsed.data.memberId}`);

  return { error: null };
}

const deleteMemberSchema = z.object({
  memberId: z.string().uuid(),
});

export type DeleteMemberState = { error: string | null; ok?: boolean };

/**
 * Soft-delete only — every FK into members (subscriptions, payments,
 * whatsapp/email logs) is `on delete restrict`, so a real DELETE would fail
 * anyway once a member has any history. Setting deleted_at is what every
 * read path (listMembers, listMembersWithStatus, getMemberById) already
 * filters on, so this makes the member disappear everywhere without losing
 * their payment/membership records.
 */
export async function deleteMember(
  _prev: DeleteMemberState,
  formData: FormData,
): Promise<DeleteMemberState> {
  const parsed = deleteMemberSchema.safeParse({ memberId: formData.get("memberId") });
  if (!parsed.success) {
    return { error: "Couldn't remove this member." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can remove members." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("members")
    .update({ status: "left", deleted_at: new Date().toISOString() })
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't remove this member: ${error.message}` };
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard");

  return { error: null, ok: true };
}

/** Undoes deleteMember — clears deleted_at and puts the member back to
 * "active" so every read path (which all filter deleted_at is null) picks
 * them back up. Their payment/membership history was never touched by the
 * soft-delete in the first place. */
export async function restoreMember(formData: FormData): Promise<void> {
  const memberId = z.string().uuid().parse(formData.get("memberId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role === "trainer") {
    throw new Error("Only an owner or staff member can restore members.");
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("members")
    .update({ status: "active", deleted_at: null })
    .eq("id", memberId)
    .eq("organization_id", ctx.organization.id);

  if (error) {
    throw new Error(`Couldn't restore this member: ${error.message}`);
  }

  revalidatePath("/dashboard/members");
  revalidatePath("/dashboard/members/deleted");
  revalidatePath("/dashboard");
}

const sendRenewalReminderSmsSchema = z.object({
  memberId: z.string().uuid(),
});

export type SendRenewalReminderSmsState = { error: string | null; sent?: boolean };

/**
 * Sends a real SMS via MSG91 (not a device deep link) reminding a member
 * their membership is expiring. Requires MSG91_AUTH_KEY, MSG91_SENDER_ID
 * and MSG91_RENEWAL_TEMPLATE_ID to be set — see .env.example.
 *
 * The `name`/`gym` keys below must match the variable placeholder names on
 * the actual MSG91 DLT template configured for MSG91_RENEWAL_TEMPLATE_ID —
 * rename them here (or rename the template's variables to match) once the
 * real template is set up in the MSG91 dashboard.
 */
export async function sendRenewalReminderSms(
  _prev: SendRenewalReminderSmsState,
  formData: FormData,
): Promise<SendRenewalReminderSmsState> {
  const parsed = sendRenewalReminderSmsSchema.safeParse({
    memberId: formData.get("memberId"),
  });
  if (!parsed.success) {
    return { error: "Couldn't send this reminder." };
  }

  if (!isSmsConfigured) {
    return {
      error:
        "SMS sending isn't set up yet — add MSG91_AUTH_KEY, MSG91_SENDER_ID and MSG91_RENEWAL_TEMPLATE_ID to .env.local.",
    };
  }

  const ctx = await getSessionContext();
  const supabase = await createClient();
  const { data: member, error } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164")
    .eq("id", parsed.data.memberId)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (error || !member) {
    return { error: "Couldn't find this member." };
  }
  if (!member.phone_e164) {
    return { error: "This member has no phone number on file." };
  }

  const name = `${member.first_name} ${member.last_name ?? ""}`.trim();
  const result = await sendTemplateSms({
    mobile: member.phone_e164,
    templateId: smsEnv.MSG91_RENEWAL_TEMPLATE_ID!,
    variables: { name, gym: ctx.organization.name },
  });

  if (!result.ok) {
    return { error: result.error };
  }
  return { error: null, sent: true };
}
