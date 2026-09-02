"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toE164 } from "@/core/phone/normalize";
import { isSmsConfigured, smsEnv } from "@/core/sms/config";
import { sendTemplateSms } from "@/core/sms/msg91";
import { sendEmail } from "@/features/email/email.service";
import { welcomeMemberEmail } from "@/features/email/templates";

const createMemberSchema = z.object({
  firstName: z.string().trim().min(1, "Enter a first name."),
  lastName: z.string().trim().optional(),
  phone: z.string().trim().min(1, "Enter a mobile number."),
  email: z.string().trim().email("Enter a valid email.").optional().or(z.literal("")),
  branchId: z.string().uuid().nullish(),
});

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
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to add a member to yet." };
  }
  // A forged/unknown branchId falls back to the caller's current branch,
  // same resolution pattern as getSessionContext's own ?branch= handling.
  const branchId =
    ctx.branches.find((b) => b.id === parsed.data.branchId)?.id ?? ctx.currentBranch.id;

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
      const { subject, html, text } = welcomeMemberEmail({ memberName, gymName });
      await sendEmail({ to: email, subject, html, text, organizationId, memberId, emailType: "welcome_member" });
    });
  }

  return { error: null, memberId: data.id };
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
