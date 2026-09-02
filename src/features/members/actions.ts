"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { toE164 } from "@/core/phone/normalize";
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
