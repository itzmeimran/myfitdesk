"use client";

import { useActionState, useState } from "react";
import { updateUserPreferences, type UpdateUserPreferencesState } from "@/features/preferences/actions";
import { Toggle } from "@/components/Toggle";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";
import { Select } from "@/components/Select";
import { MEMBERS_PAGE_SIZES } from "../member-page-size";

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
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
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

      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Personal preferences
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        These are yours alone — signing in on another device keeps them, and changing them never
        affects a colleague&apos;s view.
      </p>

      <div className="flex flex-col gap-2 border-[1.5px] border-line px-3 py-3">
        <span className="text-[12px] font-bold text-ink">Members per page</span>
        <p className="text-[11.5px] text-mute">Default number of records shown on the Members page.</p>
        <Select
          name="membersPageSize"
          aria-label="Members per page"
          defaultValue={String(membersPageSize)}
          options={MEMBERS_PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
          disabled={pending}
        />
      </div>

      <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
        <Toggle
          name="bellShowExpiring"
          checked={expiring}
          onChange={setExpiring}
          label="Show expiring memberships in notifications"
          hint="The Needs attention list of members expiring this week."
        />
      </div>

      {canSeePendingPayments ? (
        <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
          <Toggle
            name="bellShowPendingPayments"
            checked={pendingPayments}
            onChange={setPendingPayments}
            label="Show pending payments in notifications"
            hint="Payments still waiting on a UPI confirmation."
          />
        </div>
      ) : null}

      {canSeePlanUsage ? (
        <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
          <Toggle
            name="showPlanUsageWidget"
            checked={planUsage}
            onChange={setPlanUsage}
            label="Show plan usage on Overview"
            hint="A compact members/staff/validity summary. Full detail always stays on Subscription."
          />
        </div>
      ) : null}

      {canSeeFinancials ? (
        <div className="flex items-center justify-between gap-3 border-[1.5px] border-line px-3 py-3">
          <Toggle
            name="hideFinancialAmounts"
            checked={hideAmounts}
            onChange={setHideAmounts}
            label="Hide money figures on Overview"
            hint="Masks the Collected card's amounts. The eye button on that card changes this too, and the choice now sticks across reloads."
          />
        </div>
      ) : null}

      {state.ok && !pending ? <p role="status" className="text-[12px] font-bold text-positive">Preferences saved.</p> : null}
      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center press-scale bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save preferences"}
        </ButtonLabel>
      </button>
    </form>
  );
}
