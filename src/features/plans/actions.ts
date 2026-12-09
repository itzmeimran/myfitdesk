"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { assertBillingWriteAccess, billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { toMinorUnits } from "@/core/money/format";
import {
  AMOUNT_OUT_OF_RANGE,
  durationDaysField,
  gstPercentField,
  isAcceptableAmountMinor,
  labelField,
  moneyInputField,
} from "@/core/validation/limits";

// ── Groups ──────────────────────────────────────────────────────────────
// A group (Main Gym / Zumba / Cardio / …) is what a plan is sold under.
// Every gym always has at least one — the "General" default group,
// auto-created by resolve_plan_group_id (migration 0067) the first time a
// plan or membership needs one — so these actions only ever add MORE
// groups, never leave a gym with zero.

const groupSchema = z.object({
  name: labelField("Name this group."),
});

export type GroupFormState = { error: string | null; groupId?: string };

export async function createPlanGroup(
  _prev: GroupFormState,
  formData: FormData,
): Promise<GroupFormState> {
  const parsed = groupSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to attach a group to yet." };
  }
  if (ctx.role !== "owner") {
    return { error: "Only an owner can manage groups." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("plan_groups")
    .insert({
      organization_id: ctx.organization.id,
      gym_id: ctx.currentBranch.gym_id,
      name: parsed.data.name,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      return { error: "A group with this name already exists." };
    }
    return { error: `Couldn't create this group: ${error.message}` };
  }

  revalidatePath("/dashboard/plans");
  return { error: null, groupId: data.id };
}

// A group is never hard-deleted — `membership_plans.group_id` and
// `member_subscriptions.group_id` both carry `on delete restrict`
// (migration 0067), so deleting a group with any plan or membership history
// against it would need that history moved or destroyed first, which risks
// real data. Archiving (below) is the one supported way to retire a group:
// it stops new plans/sales from being filed under it (matching how an
// archived plan already stops being offered) while leaving every plan and
// membership record exactly as it was.

export async function updatePlanGroup(
  _prev: GroupFormState,
  formData: FormData,
): Promise<GroupFormState> {
  const parsed = z
    .object({ groupId: z.string().uuid(), name: labelField("Name this group.") })
    .safeParse({ groupId: formData.get("groupId"), name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can manage groups." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("plan_groups")
    .update({ name: parsed.data.name })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.groupId);

  if (error) {
    if (error.code === "23505") {
      return { error: "A group with this name already exists." };
    }
    return { error: `Couldn't update this group: ${error.message}` };
  }

  revalidatePath("/dashboard/plans");
  return { error: null };
}

export async function archivePlanGroup(formData: FormData): Promise<void> {
  const groupId = z.string().uuid().parse(formData.get("groupId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can manage groups.");
  }
  const supabase = await createClient();

  // Never archive the default group — resolve_plan_group_id (migration
  // 0067) always resolves an ungrouped plan/membership onto whichever group
  // is_default is true for, regardless of its status, so archiving it would
  // silently keep filing new custom memberships into an "archived" group
  // instead of actually refusing the write the way archiving a plan does.
  const { data: group } = await supabase
    .from("plan_groups")
    .select("is_default")
    .eq("organization_id", ctx.organization.id)
    .eq("id", groupId)
    .maybeSingle();
  if (group?.is_default) {
    throw new Error("The default group can't be archived.");
  }

  const { error } = await supabase
    .from("plan_groups")
    .update({ status: "archived" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", groupId);

  if (error) {
    throw new Error(`Couldn't archive this group: ${error.message}`);
  }

  revalidatePath("/dashboard/plans");
}

export async function unarchivePlanGroup(formData: FormData): Promise<void> {
  const groupId = z.string().uuid().parse(formData.get("groupId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can manage groups.");
  }
  const supabase = await createClient();

  const { error } = await supabase
    .from("plan_groups")
    .update({ status: "active" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", groupId);

  if (error) {
    throw new Error(`Couldn't unarchive this group: ${error.message}`);
  }

  revalidatePath("/dashboard/plans");
}

const accessWindowSchema = z.object({
  start_date: z.iso.date().nullable(),
  end_date: z.iso.date().nullable(),
  weekday: z.number().int().min(1).max(7),
  start_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  end_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
}).refine((window) => window.start_time < window.end_time, {
  message: "Each end time must be after its start time.",
});

const accessScheduleSchema = z.object({
  groupId: z.string().uuid(),
  accessMode: z.enum(["unrestricted", "scheduled"]),
  entryEarlyMinutes: z.coerce.number().int().min(0).max(120),
  entryLateMinutes: z.coerce.number().int().min(0).max(120),
  windows: z.array(accessWindowSchema).max(100),
}).superRefine((value, ctx) => {
  if (value.accessMode === "scheduled" && value.windows.length === 0) {
    ctx.addIssue({ code: "custom", path: ["windows"], message: "Add at least one access window." });
  }
  const identities = new Set<string>();
  for (const window of value.windows) {
    const identity = `${window.start_date}:${window.end_date}:${window.weekday}:${window.start_time}:${window.end_time}`;
    if (identities.has(identity)) {
      ctx.addIssue({ code: "custom", path: ["windows"], message: "Remove the duplicate access window." });
      return;
    }
    identities.add(identity);
  }
});

export type AccessScheduleFormState = { error: string | null };

/** Saves the owner's entitlement rule only. Migration 0168 intentionally has
 * no device command trigger: physical enforcement stays off until the exact
 * device model/profile passes its acceptance test. */
export async function savePlanGroupAccessSchedule(
  _prev: AccessScheduleFormState,
  formData: FormData,
): Promise<AccessScheduleFormState> {
  let rawWindows: unknown = [];
  try {
    rawWindows = JSON.parse(String(formData.get("windows") ?? "[]"));
  } catch {
    return { error: "The access windows couldn't be read. Reopen this form and try again." };
  }

  const parsed = accessScheduleSchema.safeParse({
    groupId: formData.get("groupId"),
    accessMode: formData.get("accessMode"),
    entryEarlyMinutes: formData.get("entryEarlyMinutes") ?? 0,
    entryLateMinutes: formData.get("entryLateMinutes") ?? 0,
    windows: rawWindows,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the access schedule and try again." };
  }

  const ctx = await getSessionContext();
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") return { error: "Only an owner can manage access schedules." };
  if (!ctx.currentBranch) return { error: "This organization has no branch for this schedule." };

  const supabase = await createClient();
  const { data: group, error: groupError } = await supabase
    .from("plan_groups")
    .select("id")
    .eq("id", parsed.data.groupId)
    .eq("organization_id", ctx.organization.id)
    .eq("gym_id", ctx.currentBranch.gym_id)
    .maybeSingle();
  if (groupError || !group) return { error: "That group couldn't be found in this gym." };

  const { error } = await supabase.rpc("save_dated_plan_group_access_schedule", {
    p_group_id: group.id,
    p_access_mode: parsed.data.accessMode,
    p_entry_early_minutes: parsed.data.entryEarlyMinutes,
    p_entry_late_minutes: parsed.data.entryLateMinutes,
    p_windows: parsed.data.accessMode === "scheduled" ? parsed.data.windows : [],
  });
  if (error) return { error: `Couldn't save the access schedule: ${error.message}` };

  revalidatePath("/dashboard/plans");
  return { error: null };
}

// ── Plans ───────────────────────────────────────────────────────────────

const createPlanSchema = z.object({
  name: labelField("Name this plan."),
  groupId: z.string().uuid("Choose a group."),
  durationDays: durationDaysField("Enter how many days this plan runs for."),
  priceRupees: moneyInputField("Enter a price."),
  gstEnabled: z.coerce.boolean().optional(),
  gstPercent: gstPercentField().nullish(),
});

export type CreatePlanState = { error: string | null };

export async function createPlan(
  _prev: CreatePlanState,
  formData: FormData,
): Promise<CreatePlanState> {
  const parsed = createPlanSchema.safeParse({
    name: formData.get("name"),
    groupId: formData.get("groupId"),
    durationDays: formData.get("durationDays"),
    priceRupees: formData.get("priceRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const listPriceMinor = toMinorUnits(parsed.data.priceRupees);
  if (listPriceMinor === null || listPriceMinor < 0) {
    return { error: "That doesn't look like a valid price." };
  }
  if (!isAcceptableAmountMinor(listPriceMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!ctx.currentBranch) {
    return { error: "This organization has no branch to attach a plan to yet." };
  }
  if (ctx.role !== "owner") {
    return { error: "Only an owner can manage plans." };
  }

  const supabase = await createClient();
  // A client-supplied group is trusted only to belong to this org's own
  // gym — resolve_plan_group_id (migration 0067) re-derives/creates the
  // default group server-side whenever none is given, so this can never
  // insert a plan pointing at another gym's group.
  const { data: group } = await supabase
    .from("plan_groups")
    .select("id")
    .eq("organization_id", ctx.organization.id)
    .eq("gym_id", ctx.currentBranch.gym_id)
    .eq("id", parsed.data.groupId)
    .maybeSingle();
  if (!group) {
    return { error: "That group couldn't be found — it may have been removed." };
  }

  const { error } = await supabase.from("membership_plans").insert({
    organization_id: ctx.organization.id,
    gym_id: ctx.currentBranch.gym_id,
    group_id: group.id,
    name: parsed.data.name,
    duration_days: parsed.data.durationDays,
    list_price_minor: listPriceMinor,
    currency: ctx.organization.default_currency,
    gst_enabled: parsed.data.gstEnabled ?? false,
    gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
  });

  if (error) {
    return { error: `Couldn't create this plan: ${error.message}` };
  }

  revalidatePath("/dashboard/plans");
  return { error: null };
}

const updatePlanSchema = z.object({
  planId: z.string().uuid(),
  name: labelField("Name this plan."),
  groupId: z.string().uuid("Choose a group."),
  durationDays: durationDaysField("Enter how many days this plan runs for."),
  priceRupees: moneyInputField("Enter a price."),
  gstEnabled: z.coerce.boolean().optional(),
  gstPercent: gstPercentField().nullish(),
});

export type UpdatePlanState = { error: string | null };

/**
 * Edits the catalogue entry itself — name/duration/list price. Doesn't
 * touch any existing member_subscriptions row: those already snapshot
 * their own price/duration/name at the moment they were sold
 * (plan_name_snapshot, price_minor, term dates — see the "Selling a
 * membership" note in CLAUDE.md), so changing a plan here only affects
 * what a *future* sale against this plan looks like. Allowed regardless
 * of the plan's status (including archived) — this only corrects the
 * catalogue entry, unlike archivePlan()/status, which controls whether
 * it's offered for new sales.
 */
export async function updatePlan(
  _prev: UpdatePlanState,
  formData: FormData,
): Promise<UpdatePlanState> {
  const parsed = updatePlanSchema.safeParse({
    planId: formData.get("planId"),
    name: formData.get("name"),
    groupId: formData.get("groupId"),
    durationDays: formData.get("durationDays"),
    priceRupees: formData.get("priceRupees"),
    gstEnabled: formData.get("gstEnabled") === "on",
    gstPercent: formData.get("gstPercent") || null,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const listPriceMinor = toMinorUnits(parsed.data.priceRupees);
  if (listPriceMinor === null || listPriceMinor < 0) {
    return { error: "That doesn't look like a valid price." };
  }
  if (!isAcceptableAmountMinor(listPriceMinor)) {
    return { error: AMOUNT_OUT_OF_RANGE };
  }

  const ctx = await getSessionContext();
  // A lapsed MyFitDesk package puts the gym in read-only (see
  // core/auth/billing-guard.ts). Checked here, not just in the UI.
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (ctx.role !== "owner") {
    return { error: "Only an owner can manage plans." };
  }

  const supabase = await createClient();
  const { data: group } = await supabase
    .from("plan_groups")
    .select("id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.groupId)
    .maybeSingle();
  if (!group) {
    return { error: "That group couldn't be found — it may have been removed." };
  }

  const { error } = await supabase
    .from("membership_plans")
    .update({
      name: parsed.data.name,
      group_id: group.id,
      duration_days: parsed.data.durationDays,
      list_price_minor: listPriceMinor,
      gst_enabled: parsed.data.gstEnabled ?? false,
      gst_percent: parsed.data.gstEnabled ? (parsed.data.gstPercent ?? null) : null,
    })
    .eq("organization_id", ctx.organization.id)
    .eq("id", parsed.data.planId);

  if (error) {
    return { error: `Couldn't update this plan: ${error.message}` };
  }

  revalidatePath("/dashboard/plans");
  return { error: null };
}

export async function archivePlan(formData: FormData): Promise<void> {
  const planId = z.string().uuid().parse(formData.get("planId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can manage plans.");
  }
  const supabase = await createClient();

  const { error } = await supabase
    .from("membership_plans")
    .update({ status: "archived" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", planId);

  if (error) {
    throw new Error(`Couldn't archive this plan: ${error.message}`);
  }

  revalidatePath("/dashboard/plans");
}

/** Undoes archivePlan — puts a plan back to "active" so it's offered for
 * new sales again. Doesn't touch any existing member_subscriptions row,
 * same reasoning as updatePlan: those already snapshotted their own
 * price/duration/name at sale time. */
export async function unarchivePlan(formData: FormData): Promise<void> {
  const planId = z.string().uuid().parse(formData.get("planId"));
  const ctx = await getSessionContext();
  assertBillingWriteAccess(ctx);
  if (ctx.role !== "owner") {
    throw new Error("Only an owner can manage plans.");
  }
  const supabase = await createClient();

  const { error } = await supabase
    .from("membership_plans")
    .update({ status: "active" })
    .eq("organization_id", ctx.organization.id)
    .eq("id", planId);

  if (error) {
    throw new Error(`Couldn't unarchive this plan: ${error.message}`);
  }

  revalidatePath("/dashboard/plans");
}
