"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";

const updateUserPreferencesSchema = z.object({
  bellShowExpiring: z.coerce.boolean(),
  bellShowPendingPayments: z.coerce.boolean(),
  weeklyDigestOptIn: z.coerce.boolean(),
  showPlanUsageWidget: z.coerce.boolean(),
  hideFinancialAmounts: z.coerce.boolean(),
});

export type UpdateUserPreferencesState = { error: string | null };

/** Every path that writes this table revalidates the same two places: the
 * Settings form itself, and the dashboard layout — the bell, the Overview
 * plan-usage widget and the Collected card all read these on nearly every
 * navigation, so a stale copy right after changing the toggle that controls
 * one is exactly what looks broken. */
function revalidatePreferenceConsumers(): void {
  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard", "layout");
}

/**
 * Saves this signed-in user's own personal preferences — never gated by
 * role, unlike every gym-configuration form in Settings (GymProfileForm,
 * ReminderPreferencesForm, MembershipPolicyForm all require `ctx.role ===
 * "owner"`). A preference here belongs to whoever is signed in, and RLS
 * (`user_preferences_update_own`) would refuse a write to anyone else's row
 * regardless, so there is nothing to authorize beyond "is a real user".
 *
 * `upsert` rather than `update`: the first save for a user has no existing
 * row (see the lazy-row convention in queries.ts), so this both creates and
 * updates depending on whether one already exists.
 */
export async function updateUserPreferences(
  _prev: UpdateUserPreferencesState,
  formData: FormData,
): Promise<UpdateUserPreferencesState> {
  const parsed = updateUserPreferencesSchema.safeParse({
    bellShowExpiring: formData.get("bellShowExpiring") === "on",
    bellShowPendingPayments: formData.get("bellShowPendingPayments") === "on",
    weeklyDigestOptIn: formData.get("weeklyDigestOptIn") === "on",
    showPlanUsageWidget: formData.get("showPlanUsageWidget") === "on",
    hideFinancialAmounts: formData.get("hideFinancialAmounts") === "on",
  });

  if (!parsed.success) {
    return { error: "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const supabase = await createClient();

  const base = {
    user_id: ctx.userId,
    bell_show_expiring: parsed.data.bellShowExpiring,
    bell_show_pending_payments: parsed.data.bellShowPendingPayments,
    weekly_digest_opt_in: parsed.data.weeklyDigestOptIn,
    show_plan_usage_widget: parsed.data.showPlanUsageWidget,
  };

  let { error } = await supabase
    .from("user_preferences")
    .upsert(
      { ...base, hide_financial_amounts: parsed.data.hideFinancialAmounts },
      { onConflict: "user_id" },
    );

  // Migration 0070 may not be applied yet. Writing the other four is the
  // right answer there — failing the whole save over one column would make
  // an unmigrated deployment unable to change any preference at all.
  if (error && isMissingColumnError(error)) {
    ({ error } = await supabase.from("user_preferences").upsert(base, { onConflict: "user_id" }));
  }

  if (error) {
    if (isMissingTableError(error)) {
      return { error: "Preferences aren't available on this deployment yet." };
    }
    return { error: `Couldn't save your preferences: ${error.message}` };
  }

  revalidatePreferenceConsumers();
  return { error: null };
}

/**
 * The Collected card's eye toggle, persisted (migration 0070).
 *
 * A separate single-field action rather than a reuse of the form above: the
 * eye is tapped on Overview, where the other four preferences aren't on
 * screen at all, so routing it through `updateUserPreferences` would mean
 * the client resending four values it never showed the user — and silently
 * writing whatever stale copy it happened to hold.
 *
 * Called imperatively from a Client Component (the same pattern as
 * `getNotificationsSummary` and the Add-member form), so it returns a plain
 * result instead of a `useActionState` tuple. Failure is non-fatal by
 * design: the card has already flipped optimistically, and the worst case is
 * that the choice doesn't outlive the page — exactly the behaviour this
 * replaces.
 */
export async function setHideFinancialAmounts(hidden: boolean): Promise<{ error: string | null }> {
  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { error } = await supabase
    .from("user_preferences")
    .upsert({ user_id: ctx.userId, hide_financial_amounts: hidden }, { onConflict: "user_id" });

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) {
      return { error: "Saving this isn't available on this deployment yet." };
    }
    return { error: `Couldn't save that: ${error.message}` };
  }

  revalidatePreferenceConsumers();
  return { error: null };
}
