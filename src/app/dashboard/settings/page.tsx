import { OwnerEmailVerification } from "../owner-email-verification";
import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { getWhatsAppIntegrationSummary } from "@/features/whatsapp/queries";
import { getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { resolveWhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";
import { WhatsAppSettingsCard } from "@/features/whatsapp/components/WhatsAppSettingsCard";
import { GymProfileForm } from "@/features/settings/components/GymProfileForm";
import { GymLogoUpload } from "@/features/settings/components/GymLogoUpload";
import { MembershipTaxForm } from "@/features/settings/components/MembershipTaxForm";
import { SettingsSection } from "@/features/settings/components/SettingsSection";
import { SendTestEmailButton } from "@/features/email/components/SendTestEmailButton";
import { ExportMembersButton } from "@/features/settings/components/ExportMembersButton";
import { ChangePasswordForm } from "@/features/settings/components/ChangePasswordForm";
import { DeleteAccountSheet } from "@/features/settings/components/DeleteAccountSheet";
import { initialsFor } from "@/core/text/display-name";
import { ProfilePhotoUpload } from "@/features/settings/components/ProfilePhotoUpload";
import { OwnerNameForm } from "@/features/settings/components/OwnerNameForm";
import { OtherDevicesButton } from "@/features/settings/components/OtherDevicesButton";
import { PreferencesForm } from "@/features/preferences/components/PreferencesForm";
import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { PageHeader } from "@/components/PageHeader";
import { SignOutIcon } from "@/core/ui/icons";
import { canHandlePayments, canSeeFinancialReports } from "@/core/auth/permissions";
import { resolveBranchParam } from "@/core/navigation/branch-param";

const row = "flex min-h-[52px] items-center justify-between gap-4 border-b border-line py-2 text-[15px] hover:text-accent";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const isOwner = ctx.role === "owner";
  const org = ctx.organization;
  const supabase = await createClient();
  const ownerData = isOwner ? await withTransientRetry(supabase, async (client) => {
    const [ownerEmail, integration, sender, credits, owner] = await Promise.all([
      client.rpc("owner_email_status", { p_org: org.id }),
      getWhatsAppIntegrationSummary(client, org.id),
      resolveWhatsAppSender(client, org.id).catch(() => ({ mode: "none" as const, reason: "Sending is unavailable." })),
      getWhatsAppCreditSummary(client, org.id).catch(() => null),
      client.from("staff_memberships").select("phone_e164").eq("organization_id", org.id).eq("user_id", ctx.userId).eq("role", "owner").maybeSingle(),
    ]);
    if (owner.error) throw owner.error;
    return { ownerEmail: ownerEmail.data, status: resolveWhatsAppConnectionStatus(integration, sender), credits, ownerPhone: owner.data?.phone_e164 ?? null };
  }, "dashboard/settings: owner data") : null;

  return <div className="mx-auto flex w-full max-w-[880px] flex-col px-4 pb-24 pt-5 md:px-8 md:pt-8">
    <PageHeader eyebrow="Administration" title="Settings" subtitle={ctx.currentBranch ? `${org.name} · ${ctx.currentBranch.name}` : org.name} />
    <div className="mt-6" />
    {isOwner ? <>
      {ownerData?.ownerEmail ? <OwnerEmailVerification org={org.id} {...ownerData.ownerEmail} /> : null}
      <SettingsSection id="gym" title="Gym profile" description="Details set during onboarding are locked. Contact support if one needs correcting.">
        <GymLogoUpload gymName={org.name} logoUrl={org.logo_url} />
        <GymProfileForm gymCode={org.gym_code} name={org.name} tagline={org.tagline ?? null} timezone={org.default_timezone} currency={org.default_currency} contactPhone={org.contact_phone} ownerLoginPhone={ownerData?.ownerPhone ?? null} contactEmail={ownerData?.ownerEmail?.email ?? ctx.email} address={org.address_line} country={org.country} state={org.state} city={org.city} postalCode={org.postal_code} />
      </SettingsSection>
      <SettingsSection id="policies" title="Membership & tax" description="Defaults for reminders, reports and new transactions.">
        <MembershipTaxForm gracePeriodDays={org.grace_period_days} weekStart={org.week_start} gstEnabled={org.gst_enabled} gstDefaultPercent={org.gst_default_percent} />
      </SettingsSection>
      <SettingsSection id="communication" title="Connections" description="Managed in their own pages.">
        <div className="flex flex-col">
          {ownerData ? <WhatsAppSettingsCard status={ownerData.status} creditBalance={ownerData.credits?.balance ?? null} /> : null}
          {[["billing", "Subscription"], ["smart-access", "Smart Access"], ["staff", "Team & roles"], ["branches", "Branches"]].map(([route, label]) => (
            <Link key={route} href={`/dashboard/${route}`} className={row}>
              <span>{label}</span>
              <span aria-hidden className="text-mute">→</span>
            </Link>
          ))}
        </div>
      </SettingsSection>
    </> : <div className="border-t border-line py-8">
      <span className="text-[15px] font-bold">{org.name}</span>
      <p className="mt-1 text-[14px] leading-relaxed text-mute">Only an owner can change gym-wide settings. Your personal preferences and account controls are below.</p>
    </div>}
    <SettingsSection id="preferences" title="Your preferences" description="Only affect your view, on every device. A colleague's view never changes.">
      <PreferencesForm {...ctx.preferences} canSeePendingPayments={canHandlePayments(ctx.role)} canSeePlanUsage={isOwner} canSeeFinancials={canSeeFinancialReports(ctx.role)} />
    </SettingsSection>
    <SettingsSection id="account" title="Account" description={<span className="break-all">{ctx.email || ctx.loginPhone} · <span className="capitalize">{ctx.role}</span></span>}>
      <ProfilePhotoUpload initials={initialsFor(ctx)} revision={ctx.profilePhotoRevision} />
      {isOwner ? <OwnerNameForm firstName={ctx.firstName} lastName={ctx.lastName} /> : null}
      <div className="flex flex-col divide-y divide-line border-y border-line">
        {ctx.email ? <ChangePasswordForm /> : <p className="py-4 text-[14px] text-mute">You sign in with a WhatsApp OTP. No password is needed.</p>}
        <OtherDevicesButton />
        <form action={signOut}>
          <SubmitButton icon={SignOutIcon} pendingLabel="Signing out…" className="min-h-[52px] w-full justify-start! gap-2.5 text-[15px]">Sign out</SubmitButton>
        </form>
      </div>
    </SettingsSection>
    <SettingsSection id="support" title={isOwner ? "Data & support" : "Support"} description="Get help and download the information you need.">
      {isOwner ? <div className="flex flex-col gap-3">
        <p className="text-[14px] leading-relaxed text-mute">Member list for <strong className="text-ink">{ctx.currentBranch?.name ?? "no branch selected"}</strong>: member ID, name, gender, phone, email, status and joined date. Membership and payment history are not included.</p>
        <ExportMembersButton branchId={ctx.currentBranch?.id ?? null} />
      </div> : null}
      <div className="flex flex-col">
        <a href="mailto:support@myfitdesk.app?subject=MyFitDesk%20support" className={row}><span>Contact support</span><span aria-hidden className="text-mute">→</span></a>
        {isOwner ? <a href="mailto:support@myfitdesk.app?subject=Gym%20details%20correction" className={row}><span>Request a gym details correction</span><span aria-hidden className="text-mute">→</span></a> : null}
      </div>
      {isOwner && ctx.email ? <div className="flex flex-col gap-2">
        <p className="text-[14px] text-mute">Check email delivery to your sign-in address.</p>
        <SendTestEmailButton />
      </div> : null}
    </SettingsSection>
    <SettingsSection id="danger" tone="danger" title={isOwner ? "Delete gym" : "Delete account"} description={isOwner ? "Isolates your gym immediately. Restore within 7 days to cancel automatic permanent deletion." : "Deactivates your own login immediately. Other gym accounts are unaffected."}>
      <DeleteAccountSheet isOwner={isOwner} />
    </SettingsSection>
  </div>;
}
