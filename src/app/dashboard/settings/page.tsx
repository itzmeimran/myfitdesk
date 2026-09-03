import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { publicEnv } from "@/core/config/public";
import { getNotificationPreferences } from "@/features/settings/queries";
import { GymProfileForm } from "@/features/settings/components/GymProfileForm";
import { ReminderPreferencesForm } from "@/features/settings/components/ReminderPreferencesForm";
import { MembershipPolicyForm } from "@/features/settings/components/MembershipPolicyForm";
import { getWhatsAppIntegrationSummary, listRecentWhatsAppMessages } from "@/features/whatsapp/queries";
import { WhatsAppSettingsCard } from "@/features/whatsapp/components/WhatsAppSettingsCard";
import { getPaymentGatewayIntegrationSummary } from "@/features/payment-gateway/queries";
import { PaymentGatewaySettingsCard } from "@/features/payment-gateway/components/PaymentGatewaySettingsCard";
import { SendTestEmailButton } from "@/features/email/components/SendTestEmailButton";
import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { resolveOrigin } from "@/core/http/resolve-origin";

export default async function SettingsPage() {
  const ctx = await getSessionContext();
  const isOwner = ctx.role === "owner";

  const supabase = await createClient();
  const [preferences, whatsappIntegration, whatsappMessages, paymentGatewayIntegration, origin] = await Promise.all([
    getNotificationPreferences(supabase, ctx.organization.id),
    getWhatsAppIntegrationSummary(supabase, ctx.organization.id),
    listRecentWhatsAppMessages(supabase, ctx.organization.id),
    getPaymentGatewayIntegrationSummary(supabase, ctx.organization.id),
    resolveOrigin(),
  ]);

  if (!isOwner) {
    return (
      <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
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
        <form action={signOut}>
          <SubmitButton
            pendingLabel="Signing out…"
            className="w-full border-[1.5px] border-accent py-2.5 text-[12px] font-bold text-accent hover:bg-accent hover:text-paper"
          >
            Sign out
          </SubmitButton>
        </form>
      </div>
    );
  }

  const org = ctx.organization;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <h1 className="font-display text-2xl tracking-[-0.025em]">Settings</h1>

      <GymProfileForm
        name={org.name}
        timezone={org.default_timezone}
        currency={org.default_currency}
        contactPhone={org.contact_phone}
        contactEmail={org.contact_email}
        opensAt={org.opens_at}
        closesAt={org.closes_at}
        address={org.address_line}
        country={org.country}
        state={org.state}
        city={org.city}
        postalCode={org.postal_code}
      />
      <ReminderPreferencesForm
        renewalRemindersEnabled={preferences.renewalRemindersEnabled}
        paymentRemindersEnabled={preferences.paymentRemindersEnabled}
        weeklyDigestEnabled={preferences.weeklyDigestEnabled}
        defaultChannel={preferences.defaultChannel}
      />
      <WhatsAppSettingsCard
        integration={whatsappIntegration}
        recentMessages={whatsappMessages}
        appId={publicEnv.NEXT_PUBLIC_META_APP_ID ?? null}
        configId={publicEnv.NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID ?? null}
      />
      <PaymentGatewaySettingsCard
        integration={paymentGatewayIntegration}
        organizationId={ctx.organization.id}
        origin={origin}
      />
      <MembershipPolicyForm gracePeriodDays={org.grace_period_days} weekStart={org.week_start} />

      <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Account</span>
        <div className="flex flex-col gap-0.5">
          <span className="text-[12.5px] font-bold">{ctx.email}</span>
          <span className="text-[10.5px] capitalize text-mute">{ctx.role}</span>
        </div>
        <a
          href={ctx.currentBranch ? `/dashboard/settings/export-members?branch=${ctx.currentBranch.id}` : "#"}
          className="border-[1.5px] border-ink py-2.5 text-center text-[12px] font-bold text-ink hover:bg-ink hover:text-paper"
        >
          Export member data (CSV)
        </a>
        <SendTestEmailButton />
        <form action={signOut}>
          <SubmitButton
            pendingLabel="Signing out…"
            className="w-full border-[1.5px] border-accent py-2.5 text-[12px] font-bold text-accent hover:bg-accent hover:text-paper"
          >
            Sign out
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
