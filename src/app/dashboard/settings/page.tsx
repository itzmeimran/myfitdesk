import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import {
  getNotificationPreferences,
  listRecentReminderFailures,
  listUnresolvedGatewayEvents,
} from "@/features/settings/queries";
import { getWhatsAppIntegrationSummary, listRecentWhatsAppMessages } from "@/features/whatsapp/queries";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { resolveWhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";
import { WhatsAppSettingsCard } from "@/features/whatsapp/components/WhatsAppSettingsCard";
import { GymProfileForm } from "@/features/settings/components/GymProfileForm";
import { GymLogoUpload } from "@/features/settings/components/GymLogoUpload";
import { ReminderPreferencesForm } from "@/features/settings/components/ReminderPreferencesForm";
import { ReminderActivityCard } from "@/features/settings/components/ReminderActivityCard";
import { GatewayEventsCard } from "@/features/settings/components/GatewayEventsCard";
import { MembershipPolicyForm } from "@/features/settings/components/MembershipPolicyForm";
import { GstSettingsForm } from "@/features/settings/components/GstSettingsForm";
import { SendTestEmailButton } from "@/features/email/components/SendTestEmailButton";
import { ExportMembersButton } from "@/features/settings/components/ExportMembersButton";
import { ChangePasswordForm } from "@/features/settings/components/ChangePasswordForm";
import { DeleteAccountSheet } from "@/features/settings/components/DeleteAccountSheet";
import { OwnerNameForm } from "@/features/settings/components/OwnerNameForm";
import { PreferencesForm } from "@/features/preferences/components/PreferencesForm";
import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SignOutIcon } from "@/core/ui/icons";
import { canHandlePayments, canSeeFinancialReports } from "@/core/auth/permissions";

// The Razorpay payment-gateway connection is still temporarily hidden from
// Settings (a gym needs its own Razorpay keys, which most don't have yet) —
// PaymentGatewaySettingsCard and getPaymentGatewayIntegrationSummary are
// unaffected and still fully implemented in src/features/payment-gateway/;
// re-enable the same way WhatsApp was re-enabled below. WhatsApp itself is
// no longer hidden: it now has real credits, retry/backoff and an
// automated expiry-reminder cron behind it, not just a connect button.


// The email/SMS "Reminders" card and its "Reminder activity" log are hidden for
// now: WhatsApp reminders are configured under Operations -> WhatsApp ->
// Automations, and these controls added noise. The components, actions and the
// cron they feed are all intact — flip this to true to bring them back.
const SHOW_LEGACY_REMINDER_SETTINGS = false;

export default async function SettingsPage() {
  const ctx = await getSessionContext();
  const isOwner = ctx.role === "owner";

  const supabase = await createClient();
  const preferences = await withTransientRetry(
    supabase,
    (client) => getNotificationPreferences(client, ctx.organization.id),
    "dashboard/settings: preferences",
  );
  // Owner-only: reminder_dispatches is readable by the owner alone (0048),
  // and a staff member has no reminder settings to reason about anyway.
  const [reminderFailures, gatewayEvents, whatsappIntegration, whatsappMessages, whatsappSender, whatsappCredits] =
    isOwner
      ? await withTransientRetry(
          supabase,
          (client) =>
            Promise.all([
              listRecentReminderFailures(client, ctx.organization.id),
              listUnresolvedGatewayEvents(client, ctx.organization.id),
              getWhatsAppIntegrationSummary(client, ctx.organization.id),
              listRecentWhatsAppMessages(client, ctx.organization.id, ctx.organization.default_timezone),
              // Whether this gym can actually send right now — own WABA or
              // MyFitDesk's managed fallback — not just the raw integration
              // status. See connection-status.ts's own doc comment for why the
              // two disagree for a gym sending through the managed number.
              resolveWhatsAppSender(client, ctx.organization.id).catch(
                (): Awaited<ReturnType<typeof resolveWhatsAppSender>> => ({
                  mode: "none",
                  reason: "Couldn't resolve the WhatsApp sender.",
                }),
              ),
              getWhatsAppCreditSummary(client, ctx.organization.id).catch(() => null),
            ]),
          "dashboard/settings: owner data",
        )
      : [[], [], null, [], { mode: "none" as const, reason: "" }, null];
  const whatsappStatus = resolveWhatsAppConnectionStatus(whatsappIntegration, whatsappSender);

  if (!isOwner) {
    return (
      <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
        <div className="flex flex-col gap-2 border-[1.5px] border-line p-4">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
            Gym profile
          </span>
          <span className="text-[13px] font-bold">{ctx.organization.name}</span>
          <span className="text-[11.5px] text-mute">
            Gym ID: {ctx.organization.gym_code} · {ctx.organization.default_timezone} ·{" "}
            {ctx.organization.default_currency}
          </span>
        </div>
        <p className="text-[11.5px] text-mute">Only an owner can change these settings.</p>

        <PreferencesForm
          bellShowExpiring={ctx.preferences.bellShowExpiring}
          bellShowPendingPayments={ctx.preferences.bellShowPendingPayments}
          showPlanUsageWidget={ctx.preferences.showPlanUsageWidget}
          hideFinancialAmounts={ctx.preferences.hideFinancialAmounts}
          membersPageSize={ctx.preferences.membersPageSize}
          canSeePendingPayments={canHandlePayments(ctx.role)}
          canSeePlanUsage={false}
          canSeeFinancials={canSeeFinancialReports(ctx.role)}
        />

        <ChangePasswordForm />

        <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
          <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Account</span>
          <form action={signOut}>
            <SubmitButton
              icon={SignOutIcon}
              pendingLabel="Signing out…"
              className="w-full border-[1.5px] border-accent py-2.5 text-[12px] font-bold text-accent hover:bg-accent hover:text-paper"
            >
              Sign out
            </SubmitButton>
          </form>
          <DeleteAccountSheet isOwner={false} />
        </div>
      </div>
    );
  }

  const org = ctx.organization;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl tracking-[-0.025em]">Settings</h1>
        <span className="text-[11px] text-mute">Gym ID: {org.gym_code}</span>
      </div>

      <GymLogoUpload gymName={org.name} logoUrl={org.logo_url} />

      <GymProfileForm
        name={org.name}
        timezone={org.default_timezone}
        currency={org.default_currency}
        contactPhone={org.contact_phone}
        // Always the owner's own account email, never the org's
        // independently-editable `contact_email` column — see
        // GymProfileForm's own comment on why this field is now read-only.
        contactEmail={ctx.email}
        opensAt={org.opens_at}
        closesAt={org.closes_at}
        address={org.address_line}
        country={org.country}
        state={org.state}
        city={org.city}
        postalCode={org.postal_code}
      />
      {SHOW_LEGACY_REMINDER_SETTINGS ? (
        <ReminderPreferencesForm
          renewalRemindersEnabled={preferences.renewalRemindersEnabled}
          paymentRemindersEnabled={preferences.paymentRemindersEnabled}
          defaultChannel={preferences.defaultChannel}
        />
      ) : null}
      <WhatsAppSettingsCard
        integration={whatsappIntegration}
        recentMessages={whatsappMessages}
        status={whatsappStatus}
        purchasedCredits={whatsappCredits?.purchasedTotal ?? 0}
      />
      <GatewayEventsCard events={gatewayEvents} />
      {SHOW_LEGACY_REMINDER_SETTINGS ? (
        <ReminderActivityCard
          remindersEnabled={preferences.renewalRemindersEnabled}
          lastRunAt={preferences.remindersLastRunAt}
          failures={reminderFailures}
          timeZone={org.default_timezone}
        />
      ) : null}
      <MembershipPolicyForm gracePeriodDays={org.grace_period_days} weekStart={org.week_start} />
      <GstSettingsForm gstEnabled={org.gst_enabled} gstDefaultPercent={org.gst_default_percent} />

      <PreferencesForm
        bellShowExpiring={ctx.preferences.bellShowExpiring}
        bellShowPendingPayments={ctx.preferences.bellShowPendingPayments}
        showPlanUsageWidget={ctx.preferences.showPlanUsageWidget}
        hideFinancialAmounts={ctx.preferences.hideFinancialAmounts}
        membersPageSize={ctx.preferences.membersPageSize}
        canSeePendingPayments={canHandlePayments(ctx.role)}
        canSeePlanUsage
        canSeeFinancials={canSeeFinancialReports(ctx.role)}
      />

      <ChangePasswordForm />

      <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Account</span>
        <div className="flex flex-col gap-0.5">
          <span className="text-[12.5px] font-bold">{ctx.email}</span>
          <span className="text-[10.5px] capitalize text-mute">{ctx.role}</span>
        </div>
        {isOwner ? <OwnerNameForm firstName={ctx.firstName} lastName={ctx.lastName} /> : null}
        <ExportMembersButton branchId={ctx.currentBranch?.id ?? null} />
        <SendTestEmailButton />
        <form action={signOut}>
          <SubmitButton
            icon={SignOutIcon}
            pendingLabel="Signing out…"
            className="w-full border-[1.5px] border-accent py-2.5 text-[12px] font-bold text-accent hover:bg-accent hover:text-paper"
          >
            Sign out
          </SubmitButton>
        </form>
        <DeleteAccountSheet isOwner={isOwner} />
      </div>
    </div>
  );
}
