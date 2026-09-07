"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { planLimitError } from "@/features/billing/limits";
import { createClient } from "@/core/db/server-client";
import { createNotification } from "@/features/notifications/create-notification";
import { labelField } from "@/core/validation/limits";

const createBranchSchema = z.object({
  name: labelField("Name this branch."),
});

export type CreateBranchState = { error: string | null };

export async function createBranch(
  _prev: CreateBranchState,
  formData: FormData,
): Promise<CreateBranchState> {
  const parsed = createBranchSchema.safeParse({ name: formData.get("name") });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can add branches." };
  }
  if (!ctx.currentBranch) {
    return { error: "This organization has no gym set up to attach a branch to yet." };
  }

  const supabase = await createClient();

  const limitError = await planLimitError(supabase, ctx, "branches");
  if (limitError) return { error: limitError };

  const { data, error } = await supabase
    .from("branches")
    .insert({
      organization_id: ctx.organization.id,
      gym_id: ctx.currentBranch.gym_id,
      name: parsed.data.name,
      timezone: ctx.organization.default_timezone,
      currency: ctx.organization.default_currency,
    })
    .select("id")
    .single();

  if (error) {
    return { error: `Couldn't add this branch: ${error.message}` };
  }

  await createNotification(supabase, {
    organizationId: ctx.organization.id,
    branchId: data.id,
    type: "branch_added",
    title: "New branch added",
    description: parsed.data.name,
    entityType: "branch",
    entityId: data.id,
    createdBy: ctx.userId,
  });

  revalidatePath("/dashboard/branches");
  return { error: null };
}

const updateBranchSchema = z.object({
  branchId: z.string().uuid(),
  name: labelField("Name this branch."),
});

export type UpdateBranchState = { error: string | null };

export async function updateBranch(
  _prev: UpdateBranchState,
  formData: FormData,
): Promise<UpdateBranchState> {
  const parsed = updateBranchSchema.safeParse({
    branchId: formData.get("branchId"),
    name: formData.get("name"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can rename branches." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("branches")
    .update({ name: parsed.data.name })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.branchId);

  if (error) {
    return { error: `Couldn't rename this branch: ${error.message}` };
  }

  revalidatePath("/dashboard/branches");
  return { error: null };
}

/**
 * Marks a branch archived — it's never hard-deleted (every tenant table
 * has a restrict-on-delete FK to it), just stops being offered as a
 * working branch: getSessionContext() won't resolve an archived branch as
 * `currentBranch` (falls back to the first active one instead), and every
 * branch-picker in the app (BranchSwitchSheet, the Add-member wizard,
 * staff assignment) is filtered to active branches at its call site.
 * Blocks archiving the last active branch — same reasoning as not being
 * able to remove the org's only owner: it would leave nothing to work
 * from until a new branch is created.
 */
export async function archiveBranch(formData: FormData): Promise<void> {
  const branchId = z.string().uuid().parse(formData.get("branchId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can archive branches.");
  }

  const supabase = await createClient();
  const { count, error: countError } = await supabase
    .from("branches")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.organization.id)
    .eq("status", "active")
    .neq("id", branchId);
  if (countError) {
    throw new Error(`Couldn't check the remaining branches: ${countError.message}`);
  }
  if (!count) {
    throw new Error("Can't archive the only active branch — add another branch first.");
  }

  const { error } = await supabase
    .from("branches")
    .update({ status: "archived" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", branchId);

  if (error) {
    throw new Error(`Couldn't archive this branch: ${error.message}`);
  }

  revalidatePath("/dashboard/branches");
}

export async function unarchiveBranch(formData: FormData): Promise<void> {
  const branchId = z.string().uuid().parse(formData.get("branchId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can unarchive branches.");
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("branches")
    .update({ status: "active" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", branchId);

  if (error) {
    throw new Error(`Couldn't unarchive this branch: ${error.message}`);
  }

  revalidatePath("/dashboard/branches");
}
