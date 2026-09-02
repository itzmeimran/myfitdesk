"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";

const updateGymProfileSchema = z.object({
  name: z.string().trim().min(1, "Name this gym."),
  timezone: z.string().trim().min(1, "Enter a timezone."),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .length(3, "Use a 3-letter currency code, e.g. INR."),
});

export type UpdateGymProfileState = { error: string | null };

export async function updateGymProfile(
  _prev: UpdateGymProfileState,
  formData: FormData,
): Promise<UpdateGymProfileState> {
  const parsed = updateGymProfileSchema.safeParse({
    name: formData.get("name"),
    timezone: formData.get("timezone"),
    currency: formData.get("currency"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can edit gym settings." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organizations")
    .update({
      name: parsed.data.name,
      default_timezone: parsed.data.timezone,
      default_currency: parsed.data.currency,
    })
    .eq("id", ctx.organization.id);

  if (error) {
    return { error: `Couldn't save these details: ${error.message}` };
  }

  revalidatePath("/dashboard", "layout");
  return { error: null };
}

const updateReminderPreferencesSchema = z.object({
  renewalRemindersEnabled: z.coerce.boolean(),
  paymentRemindersEnabled: z.coerce.boolean(),
});

export type UpdateReminderPreferencesState = { error: string | null };

export async function updateReminderPreferences(
  _prev: UpdateReminderPreferencesState,
  formData: FormData,
): Promise<UpdateReminderPreferencesState> {
  const parsed = updateReminderPreferencesSchema.safeParse({
    renewalRemindersEnabled: formData.get("renewalRemindersEnabled") === "on",
    paymentRemindersEnabled: formData.get("paymentRemindersEnabled") === "on",
  });

  if (!parsed.success) {
    return { error: "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only an owner can change reminder settings." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("notification_preferences").upsert(
    {
      organization_id: ctx.organization.id,
      renewal_reminders_enabled: parsed.data.renewalRemindersEnabled,
      payment_reminders_enabled: parsed.data.paymentRemindersEnabled,
    },
    { onConflict: "organization_id" },
  );

  if (error) {
    return { error: `Couldn't save reminder settings: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  return { error: null };
}
