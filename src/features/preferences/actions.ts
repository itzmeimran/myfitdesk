"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { isMissingTableError } from "@/core/db/missing-table";

const updateUserPreferencesSchema = z.object({
  bellShowExpiring: z.coerce.boolean(),
  bellShowPendingPayments: z.coerce.boolean(),
  weeklyDigestOptIn: z.coerce.boolean(),
  showPlanUsageWidget: z.coerce.boolean(),
});

export type UpdateUserPreferencesState = { error: string | null };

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
  });

  if (!parsed.success) {
    return { error: "Check the form and try again." };
  }

  const ctx = await getSessionContext();
  const supabase = await createClient();

  const { error } = await supabase.from("user_preferences").upsert(
    {
      user_id: ctx.userId,
      bell_show_expiring: parsed.data.bellShowExpiring,
      bell_show_pending_payments: parsed.data.bellShowPendingPayments,
      weekly_digest_opt_in: parsed.data.weeklyDigestOptIn,
      show_plan_usage_widget: parsed.data.showPlanUsageWidget,
    },
    { onConflict: "user_id" },
  );

  if (error) {
    if (isMissingTableError(error)) {
      return { error: "Preferences aren't available on this deployment yet." };
    }
    return { error: `Couldn't save your preferences: ${error.message}` };
  }

  revalidatePath("/dashboard/settings");
  // Both consumers of these preferences render on nearly every navigation
  // (the bell in the header, the Overview plan-usage widget) — a stale copy
  // there would be confusing right after changing the toggle that controls
  // it.
  revalidatePath("/dashboard", "layout");
  return { error: null };
}
