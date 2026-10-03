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
import { MembershipPolicyForm } from "@/features/settings/components/MembershipPolicyForm";
import { GstSettingsForm } from "@/features/settings/components/GstSettingsForm";
import { SendTestEmailButton } from "@/features/email/components/SendTestEmailButton";
import { ExportMembersButton } from "@/features/settings/components/ExportMembersButton";
import { ChangePasswordForm } from "@/features/settings/components/ChangePasswordForm";
import { DeleteAccountSheet } from "@/features/settings/components/DeleteAccountSheet";
import { OwnerNameForm } from "@/features/settings/components/OwnerNameForm";
import { OtherDevicesButton } from "@/features/settings/components/OtherDevicesButton";
import { PreferencesForm } from "@/features/preferences/components/PreferencesForm";
import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { PageHeader } from "@/components/PageHeader";
import { SignOutIcon } from "@/core/ui/icons";
import { canHandlePayments, canSeeFinancialReports } from "@/core/auth/permissions";
import { resolveBranchParam } from "@/core/navigation/branch-param";

const card = "flex min-w-0 flex-col gap-3 border-[1.5px] border-line p-4";
const columns = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] items-start gap-4";

function Section({ id, title, description, children }: { id: string; title: string; description: string; children: React.ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-title`} className="flex min-w-0 scroll-mt-24 flex-col gap-4">
    <div><h2 id={`${id}-title`} className="text-[17px] font-bold">{title}</h2><p className="mt-1 text-[12.5px] leading-relaxed text-mute">{description}</p></div>
    {children}
  </section>;
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const isOwner = ctx.role === "owner";
  const org = ctx.organization;
  const supabase = await createClient();
  const ownerData = isOwner ? await withTransientRetry(supabase, async (client) => {
    const [integration, sender, credits, owner] = await Promise.all([
      getWhatsAppIntegrationSummary(client, org.id),
      resolveWhatsAppSender(client, org.id).catch(() => ({ mode: "none" as const, reason: "Sending is unavailable." })),
      getWhatsAppCreditSummary(client, org.id).catch(() => null),
      client.from("staff_memberships").select("phone_e164").eq("organization_id", org.id).eq("user_id", ctx.userId).eq("role", "owner").maybeSingle(),
    ]);
    if (owner.error) throw owner.error;
    return { status: resolveWhatsAppConnectionStatus(integration, sender), credits, ownerPhone: owner.data?.phone_e164 ?? null };
  }, "dashboard/settings: owner data") : null;
  const sections = [
    ...(isOwner ? [["gym", "Gym profile"], ["policies", "Membership & tax"], ["communication", "Communication"]] : []),
    ["preferences", "Personal preferences"], ["account", "Account & security"], ["support", isOwner ? "Data & support" : "Support"],
  ];

  return <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-4 py-5 md:px-8 md:py-8">
    <PageHeader eyebrow="Administration" title="Settings" subtitle={`Manage your gym and your own account · Gym ID: ${org.gym_code}`} />
    <nav aria-label="Settings sections" className="flex flex-wrap gap-2 border-b-[1.5px] border-line pb-4">
      {sections.map(([id, label]) => <a key={id} href={`#${id}`} className="flex min-h-[44px] items-center border-[1.5px] border-line px-3 py-2 text-[12px] font-bold hover:border-ink focus-visible:outline-ink">{label}</a>)}
    </nav>
    {isOwner ? <>
      <Section id="gym" title="Gym profile" description="Gym-wide details used on member messages and receipts.">
        <GymLogoUpload gymName={org.name} logoUrl={org.logo_url} />
        <GymProfileForm name={org.name} timezone={org.default_timezone} currency={org.default_currency} contactPhone={org.contact_phone} ownerLoginPhone={ownerData?.ownerPhone ?? null} contactEmail={ctx.email} opensAt={org.opens_at} closesAt={org.closes_at} address={org.address_line} country={org.country} state={org.state} city={org.city} postalCode={org.postal_code} />
      </Section>
      <Section id="policies" title="Membership & tax" description="Defaults for reminders, weekly reporting and new transactions.">
        <div className={columns}><MembershipPolicyForm gracePeriodDays={org.grace_period_days} weekStart={org.week_start} /><GstSettingsForm gstEnabled={org.gst_enabled} gstDefaultPercent={org.gst_default_percent} /></div>
      </Section>
      <Section id="communication" title="Communication" description="Member messaging is managed in its own workspace.">
        <div className={columns}>{ownerData ? <WhatsAppSettingsCard status={ownerData.status} creditBalance={ownerData.credits?.balance ?? null} /> : null}
          <div className={card}><h3 className="text-[12px] font-bold uppercase tracking-[0.13em] text-mute">Administration shortcuts</h3><p className="text-[12.5px] leading-relaxed text-mute">Manage your subscription, team access and branches in their dedicated pages.</p>
            <div className="flex flex-wrap gap-2">{[["billing", "Subscription"], ["staff", "Team & roles"], ["branches", "Branches"]].map(([route, label]) => <Link key={route} href={`/dashboard/${route}`} className="flex min-h-[44px] items-center border-[1.5px] border-line px-3 text-[12px] font-bold">{label} →</Link>)}</div>
          </div>
        </div>
      </Section>
    </> : <div className={card}><span className="text-[14px] font-bold">{org.name}</span><p className="text-[12.5px] text-mute">Only an owner can change gym-wide settings. Your personal preferences and account controls are below.</p></div>}
    <Section id="preferences" title="Personal preferences" description="Saved for your account across devices. These choices do not change a colleague's view.">
      <PreferencesForm {...ctx.preferences} canSeePendingPayments={canHandlePayments(ctx.role)} canSeePlanUsage={isOwner} canSeeFinancials={canSeeFinancialReports(ctx.role)} />
    </Section>
    <Section id="account" title="Account & security" description="Your sign-in details and account access.">
      <div className={columns}>
        <div className={card}><h3 className="text-[12px] font-bold uppercase tracking-[0.13em] text-mute">Your account</h3><span className="break-all text-[13px] font-bold">{ctx.email}</span><span className="text-[12px] capitalize text-mute">{ctx.role}</span>{isOwner ? <OwnerNameForm firstName={ctx.firstName} lastName={ctx.lastName} /> : null}<OtherDevicesButton />
          <form action={signOut}><SubmitButton icon={SignOutIcon} pendingLabel="Signing out…" className="min-h-[44px] w-full border-[1.5px] border-ink py-2.5 text-[12px] font-bold">Sign out</SubmitButton></form>
        </div><ChangePasswordForm />
      </div>
      <div className="flex flex-col gap-3 border-[1.5px] border-accent p-4"><h3 className="text-[12px] font-bold uppercase tracking-[0.13em] text-accent">Danger area</h3><p className="text-[12.5px] leading-relaxed text-mute">{isOwner ? "Requesting deletion immediately deactivates this gym for you and your team. Data is retained for review before permanent deletion." : "Requesting deletion immediately deactivates your own login. Other gym accounts are unaffected."}</p><DeleteAccountSheet isOwner={isOwner} /></div>
    </Section>
    <Section id="support" title={isOwner ? "Data & support" : "Support"} description="Get help and download the information you need.">
      <div className={columns}>
        {isOwner ? <div className={card}><h3 className="text-[12px] font-bold uppercase tracking-[0.13em] text-mute">Member list export</h3><p className="text-[12.5px] leading-relaxed text-mute">Branch: <strong className="text-ink">{ctx.currentBranch?.name ?? "No branch selected"}</strong>. Includes member ID, name, gender, phone, email, status and joined date. Membership and payment history are not included.</p><ExportMembersButton branchId={ctx.currentBranch?.id ?? null} /></div> : null}
        <div className={card}><h3 className="text-[12px] font-bold uppercase tracking-[0.13em] text-mute">Help & troubleshooting</h3><a href="mailto:support@myfitdesk.app?subject=MyFitDesk%20support" className="flex min-h-[44px] items-center text-[13px] font-bold text-accent underline">Contact support →</a>{isOwner ? <><a href="mailto:support@myfitdesk.app?subject=Gym%20details%20correction" className="flex min-h-[44px] items-center text-[13px] font-bold underline">Request a gym details correction →</a><p className="text-[12px] text-mute">Check email delivery to your sign-in address.</p><SendTestEmailButton /></> : null}</div>
      </div>
    </Section>
  </div>;
}
