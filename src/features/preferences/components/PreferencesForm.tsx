"use client";

import { useActionState, useState } from "react";
import { updateUserPreferences, type UpdateUserPreferencesState } from "@/features/preferences/actions";
import { Toggle } from "@/components/Toggle";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";
import { Select } from "@/components/Select";
import { MEMBERS_PAGE_SIZES } from "../member-page-size";
import { errorBox, okText, primaryButton } from "@/features/settings/components/styles";

const initialState: UpdateUserPreferencesState = { error: null };

/**
 * Personal preferences — belong to the signed-in user, not the gym, so
 * unlike every other Settings form this one has no `ctx.role === "owner"`
 * gate: RLS (`user_preferences_update_own`) already refuses a write to
 * anyone but the caller's own row, and every role has preferences worth
 * setting (the bell toggles apply to staff and trainers too).
 *
 * Deliberately separate from ReminderPreferencesForm just above it in
 * Settings — that form is gym policy ("does this gym remind ITS MEMBERS"),
 * owner-only, stored in notification_preferences; this one is personal
 * ("what does THIS PERSON want to see"), stored in user_preferences
 * (migration 0057). Keeping the two forms apart is deliberate, not an
 * oversight — merging them would blur exactly the scope boundary this
 * audit was asked to draw.
 */
export function PreferencesForm({
  bellShowExpiring,
  bellShowPendingPayments,
  showPlanUsageWidget,
  hideFinancialAmounts,
  membersPageSize,
  canSeePendingPayments,
  canSeePlanUsage,
  canSeeFinancials,
}: {
  bellShowExpiring: boolean;
  bellShowPendingPayments: boolean;
  showPlanUsageWidget: boolean;
  hideFinancialAmounts: boolean;
  membersPageSize: number;
  /** Trainers have no payment access at all (payments_select RLS) — showing
   * this toggle to one would control a section they can never see anyway. */
  canSeePendingPayments: boolean;
  /** Plan/subscription data is owner-only everywhere else in the app — see
   * canSeeFinancialReports's neighbor, and /dashboard/billing's own
   * owner-only gate — so only an owner gets a reason to hide its widget. */
  canSeePlanUsage: boolean;
  /** The Collected card is owner-only (canSeeFinancialReports), so only an
   * owner has amounts on Overview there is any point masking. */
  canSeeFinancials: boolean;
}) {
  const [state, formAction, pending] = useActionState(updateUserPreferences, initialState);
  const [expiring, setExpiring] = useState(bellShowExpiring);
  const [pendingPayments, setPendingPayments] = useState(bellShowPendingPayments);
  const [planUsage, setPlanUsage] = useState(showPlanUsageWidget);
  const [hideAmounts, setHideAmounts] = useState(hideFinancialAmounts);

  return (
    <form action={formAction} className="flex flex-col gap-6">
      {/* Fields hidden from a role that can't see the thing they control
          still round-trip their existing value, rather than silently
          flipping to false the moment a trainer saves this form. */}
      {!canSeePendingPayments && bellShowPendingPayments ? (
        <input type="hidden" name="bellShowPendingPayments" value="on" />
      ) : null}
      {!canSeePlanUsage && showPlanUsageWidget ? (
        <input type="hidden" name="showPlanUsageWidget" value="on" />
      ) : null}
      {!canSeeFinancials && hideFinancialAmounts ? (
        <input type="hidden" name="hideFinancialAmounts" value="on" />
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[15px] font-medium">Members per page</span>
          <span className="text-[13px] text-mute">On the Members list.</span>
        </div>
        <div className="w-full sm:w-40 sm:flex-none">
          <Select
            name="membersPageSize"
            aria-label="Members per page"
            defaultValue={String(membersPageSize)}
            options={MEMBERS_PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
            disabled={pending}
          />
        </div>
      </div>

      <Toggle
        name="bellShowExpiring"
        density="comfortable"
        checked={expiring}
        onChange={setExpiring}
        disabled={pending}
        label="Expiring memberships in the bell"
        hint="The Needs attention list of members expiring this week."
      />

      {canSeePendingPayments ? (
        <Toggle
          name="bellShowPendingPayments"
          density="comfortable"
          checked={pendingPayments}
          onChange={setPendingPayments}
          disabled={pending}
          label="Pending payments in the bell"
          hint="Payments still waiting on a UPI confirmation."
        />
      ) : null}

      {canSeePlanUsage ? (
        <Toggle
          name="showPlanUsageWidget"
          density="comfortable"
          checked={planUsage}
          onChange={setPlanUsage}
          disabled={pending}
          label="Plan usage on Overview"
          hint="A compact members, staff and validity summary. Full detail always stays on Subscription."
        />
      ) : null}

      {canSeeFinancials ? (
        <Toggle
          name="hideFinancialAmounts"
          density="comfortable"
          checked={hideAmounts}
          onChange={setHideAmounts}
          disabled={pending}
          label="Hide money figures on Overview"
          hint="Masks the Collected card's amounts. The eye button on that card changes this too."
        />
      ) : null}

      {state.ok && !pending ? <p role="status" className={okText}>Preferences saved.</p> : null}
      {state.error ? <p role="alert" className={errorBox}>{state.error}</p> : null}

      <button type="submit" disabled={pending} className={primaryButton}>
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save preferences"}
        </ButtonLabel>
      </button>
    </form>
  );
}
