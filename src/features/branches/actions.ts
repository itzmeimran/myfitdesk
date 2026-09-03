"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { createNotification } from "@/features/notifications/create-notification";

const createBranchSchema = z.object({
  name: z.string().trim().min(1, "Name this branch."),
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
  if (ctx.role !== "owner") {
    return { error: "Only an owner can add branches." };
  }
  if (!ctx.currentBranch) {
    return { error: "This organization has no gym set up to attach a branch to yet." };
  }

  const supabase = await createClient();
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
