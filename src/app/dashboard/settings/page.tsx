import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getNotificationPreferences } from "@/features/settings/queries";
import { GymProfileForm } from "@/features/settings/components/GymProfileForm";
import { ReminderPreferencesForm } from "@/features/settings/components/ReminderPreferencesForm";

export default async function SettingsPage() {
  const ctx = await getSessionContext();
  const isOwner = ctx.role === "owner";

  const supabase = await createClient();
  const preferences = await getNotificationPreferences(supabase, ctx.organization.id);

  if (!isOwner) {
    return (
      <div className="flex flex-col gap-5 px-4 py-5">
        <div className="flex flex-col gap-2 border-[1.5px] border-line p-4">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
            Gym profile
          </span>
          <span className="text-[13px] font-bold">{ctx.organization.name}</span>
          <span className="text-[11.5px] text-mute">
            {ctx.organization.default_timezone} · {ctx.organization.default_currency}
          </span>
        </div>
        <p className="text-[11.5px] text-mute">Only an owner can change these settings.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      <GymProfileForm
        name={ctx.organization.name}
        timezone={ctx.organization.default_timezone}
        currency={ctx.organization.default_currency}
      />
      <ReminderPreferencesForm
        renewalRemindersEnabled={preferences.renewalRemindersEnabled}
        paymentRemindersEnabled={preferences.paymentRemindersEnabled}
      />
    </div>
  );
}
