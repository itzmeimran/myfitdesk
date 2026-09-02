"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { createServiceClient } from "@/core/db/service-client";

// This file lives outside src/features/** on purpose: sending an invite
// needs supabase.auth.admin.inviteUserByEmail, which needs the service-role
// key. features/** is lint-blocked from importing that client so that every
// feature mutation stays governed by RLS — this is the "admin scripts /
// webhook handlers / signup RPC" carve-out (see eslint.config.mjs).

const inviteStaffSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
  role: z.enum(["owner", "staff"]),
  branchId: z.string().uuid().optional().or(z.literal("")),
});

export type InviteStaffState = { error: string | null };

async function resolveOrigin(): Promise<string> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host");
  const proto =
    requestHeaders.get("x-forwarded-proto") ??
    (process.env.NODE_ENV === "development" ? "http" : "https");
  return `${proto}://${host}`;
}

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

  const branchId = parsed.data.role === "staff" ? parsed.data.branchId || null : null;
  if (parsed.data.role === "staff" && !branchId) {
    return { error: "Pick a branch for this staff member." };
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

  const redirectTo = `${await resolveOrigin()}/auth/callback?next=/invite/accept`;
  const serviceClient = createServiceClient();
  const { error: inviteError } = await serviceClient.auth.admin.inviteUserByEmail(
    parsed.data.email,
    { redirectTo },
  );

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
