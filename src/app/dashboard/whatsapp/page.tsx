import { getSessionContext } from "@/core/auth/get-session-context";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { PageHeader } from "@/components/PageHeader";
import { WhatsAppTabs } from "@/features/whatsapp/components/WhatsAppTabs";
import { resolveWhatsAppTab } from "@/features/whatsapp/tab-nav";
import { OverviewTab } from "@/features/whatsapp/components/tabs/OverviewTab";
import { MessageHistoryTab, type MessageHistorySearchParams } from "@/features/whatsapp/components/tabs/MessageHistoryTab";
import { AutomationsTab } from "@/features/whatsapp/components/tabs/AutomationsTab";
import { TemplatesTab } from "@/features/whatsapp/components/tabs/TemplatesTab";
import { BulkMessagesTab } from "@/features/whatsapp/components/tabs/BulkMessagesTab";
import { RealtimeRefresher } from "@/components/RealtimeRefresher";

/**
 * The WhatsApp module — Overview / Message History / Automations / Bulk
 * Messages, one tab-based screen replacing what used to be a single
 * long scroll (2026-09 redesign). `/dashboard/communications` redirects here
 * with `?tab=bulk` (see next.config.ts) — same route-move pattern this app
 * already used once for `/dashboard/settings/whatsapp` → `/dashboard/whatsapp`.
 *
 * The connection banner (own WABA vs MyFitDesk's managed sender vs neither),
 * credits, automation status and health all live inside OverviewTab, which
 * is the one place that resolves `resolveWhatsAppSender` for display — this
 * page itself stays a thin tab dispatcher.
 *
 * Owner-only, same reasoning as before: connecting/disconnecting, credits,
 * reminder settings and bulk sends are all owner-gated at the RLS/action
 * layer already (see AUDIT/CLAUDE.md's own permissions notes) — this is
 * presentation, not the real enforcement.
 */
export default async function WhatsAppPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; branch?: string; purchasePage?: string } & MessageHistorySearchParams>;
}) {
  const params = await searchParams;
  const ctx = await getSessionContext(resolveBranchParam(params));

  if (ctx.role !== "owner") {
    return <div className="px-4 py-10 text-center text-sm text-mute md:px-8">Only an owner can manage WhatsApp.</div>;
  }

  const tab = resolveWhatsAppTab(params.tab);

  return (
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      <RealtimeRefresher subscriptions={[
        { table: "whatsapp_credit_balances", filter: `organization_id=eq.${ctx.organization.id}` },
        { table: "whatsapp_integrations", filter: `organization_id=eq.${ctx.organization.id}` },
      ]} />
      <WhatsAppTabs activeTab={tab} />
      <PageHeader
        eyebrow="Operations"
        title="WhatsApp Business"
        subtitle="Connection, credits, automations and member messaging in one place."
      />

      {tab === "overview" ? (
        <OverviewTab organizationId={ctx.organization.id} timezone={ctx.organization.default_timezone}
          purchasePage={Math.max(1, Number.parseInt(params.purchasePage ?? "1", 10) || 1)} />
      ) : tab === "history" ? (
        <MessageHistoryTab
          organizationId={ctx.organization.id}
          timeZone={ctx.organization.default_timezone}
          params={params}
          preferredPageSize={ctx.preferences.whatsappHistoryPageSize}
        />
      ) : tab === "automations" ? (
        <AutomationsTab organizationId={ctx.organization.id} />
      ) : tab === "templates" ? (
        <TemplatesTab organizationId={ctx.organization.id} />
      ) : (
        <BulkMessagesTab
          organizationId={ctx.organization.id}
          branchId={ctx.currentBranch?.id ?? null}
          branchTimezone={ctx.currentBranch?.timezone ?? ctx.organization.default_timezone}
          gracePeriodDays={ctx.organization.grace_period_days}
          gymName={ctx.organization.name}
          branchName={ctx.currentBranch?.name ?? ""}
        />
      )}
    </div>
  );
}
