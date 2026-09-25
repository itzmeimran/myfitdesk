import { createClient } from "@/core/db/server-client";
import {
  listBulkReminderCandidates,
  summarizeBulkCandidates,
  getBulkMessageTemplates,
  getChannelAvailability,
  listRecentBulkRuns,
  listCommunicationGroups,
  listBranchMembersForBroadcast,
  type BulkCategoryCounts,
  type BulkMessageTemplates,
  type ChannelAvailability,
  type BulkRunRow,
  type CommunicationGroup,
  type BroadcastMember,
} from "@/features/communications/queries";
import { getWhatsAppCreditSummary, getWhatsAppCreditRate } from "@/features/whatsapp/credits";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { BulkCommunicationsBoard } from "@/features/communications/components/BulkCommunicationsBoard";
import type { BulkReminderCategory } from "@/core/membership/status";
import { WarningIcon } from "@/core/ui/icons";
import { EmptyState } from "@/components/EmptyState";
import { getLiveWhatsAppTemplateCatalog, type LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import { BroadcastGroupsPanel } from "@/features/communications/components/BroadcastGroupsPanel";

type BulkMessagesData = {
  counts: Record<BulkReminderCategory, BulkCategoryCounts>;
  templates: BulkMessageTemplates;
  availability: ChannelAvailability;
  recentRuns: BulkRunRow[];
  whatsappCredits: { balance: number; rate: number };
  groups: CommunicationGroup[];
  broadcastMembers: BroadcastMember[];
  broadcastTemplates: LiveWhatsAppTemplate[];
  broadcastTemplateError: string | null;
};

type LoadResult = { ok: true; data: BulkMessagesData } | { ok: false; error: string };

/** All the data-fetching, isolated from JSX construction — a lint rule
 * (react-hooks/error-boundaries) correctly points out that wrapping JSX
 * itself in try/catch doesn't actually catch a rendering error, since React
 * doesn't execute a child component the moment its JSX is written. Real
 * risk here is entirely in these awaited queries, so this is what the
 * try/catch actually needs to cover. */
async function loadBulkMessagesData(
  organizationId: string,
  branchId: string,
  branchTimezone: string,
  gracePeriodDays: number,
): Promise<LoadResult> {
  try {
    const supabase = await createClient();
    const [candidatesByCategory, templates, availability, recentRuns, groups, memberAudience, liveCatalog] = await Promise.all([
      listBulkReminderCandidates(supabase, organizationId, branchId, branchTimezone, gracePeriodDays),
      getBulkMessageTemplates(supabase, organizationId),
      getChannelAvailability(supabase, organizationId),
      listRecentBulkRuns(supabase, organizationId),
      listCommunicationGroups(supabase, organizationId, branchId),
      listBranchMembersForBroadcast(supabase, organizationId, branchId),
      getLiveWhatsAppTemplateCatalog(supabase, organizationId),
    ]);

    const counts = Object.fromEntries(
      (Object.keys(candidatesByCategory) as BulkReminderCategory[]).map((category) => [
        category,
        summarizeBulkCandidates(candidatesByCategory[category]),
      ]),
    ) as Record<BulkReminderCategory, BulkCategoryCounts>;

    const [{ balance }, utilityRate] = await Promise.all([
      getWhatsAppCreditSummary(supabase, organizationId),
      getWhatsAppCreditRate(supabase, WHATSAPP_TEMPLATES.membership_due.category),
    ]);

    return {
      ok: true,
      data: {
        counts,
        templates,
        availability,
        recentRuns,
        whatsappCredits: { balance, rate: utilityRate },
        groups,
        broadcastMembers: memberAudience.members,
        broadcastTemplates: liveCatalog.ok
          ? liveCatalog.templates.filter((template) => template.status === "APPROVED" && template.sendableByMyFitDesk)
          : [],
        broadcastTemplateError: liveCatalog.ok ? null : liveCatalog.error,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong loading this screen." };
  }
}

/**
 * Bulk Messages, as a WhatsApp module tab rather than its own route
 * (previously /dashboard/communications, which now redirects here — see
 * next.config.ts). Same feature underneath (src/features/communications/),
 * moved and hardened rather than rebuilt: this is the exact screen spec
 * section 8 reported as showing a generic error, and both the
 * getWhatsAppIntegrationSummary column-guard fix (see queries.ts) and this
 * tab's own load-result error state are aimed at that — whichever of the two
 * was the live cause, both are now closed, and this tab can never hand a raw
 * crash to the dashboard error boundary regardless.
 */
export async function BulkMessagesTab({
  organizationId,
  branchId,
  branchTimezone,
  gracePeriodDays,
  gymName,
  branchName,
}: {
  organizationId: string;
  branchId: string | null;
  branchTimezone: string;
  gracePeriodDays: number;
  gymName: string;
  branchName: string;
}) {
  if (!branchId) {
    return (
      <EmptyState title="No branch selected" body="Choose a branch to send bulk reminders for." />
    );
  }

  const result = await loadBulkMessagesData(organizationId, branchId, branchTimezone, gracePeriodDays);

  if (!result.ok) {
    return (
      <div className="fade-in flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
        <WarningIcon size={26} className="text-accent" aria-hidden />
        <span className="font-display text-base">Bulk campaign could not be loaded</span>
        <p className="max-w-sm text-[12px] text-mute">{result.error}</p>
        <a
          href="/dashboard/whatsapp?tab=bulk"
          className="press-scale mt-1 flex min-h-[42px] items-center justify-center border-[1.5px] border-ink px-5 text-[12px] font-bold text-ink hover:bg-ink hover:text-paper"
        >
          Retry
        </a>
      </div>
    );
  }

  const { counts, templates, availability, recentRuns, whatsappCredits, groups, broadcastMembers, broadcastTemplates, broadcastTemplateError } = result.data;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[12px] text-mute">
        Send a renewal reminder by SMS or WhatsApp to every member who is due, expiring soon, or already expired
        on {branchName}.
      </p>
      <BulkCommunicationsBoard
        counts={counts}
        availability={availability}
        templates={templates}
        recentRuns={recentRuns}
        gymName={gymName}
        branchName={branchName}
        whatsappCredits={whatsappCredits}
      />
      <div className="flex flex-col gap-3 border-t-[1.5px] border-line pt-5">
        <h2 className="font-display text-[18px]">Audience broadcasts</h2>
        <p className="text-[11.5px] text-mute">
          Save a member group, choose an approved live Meta template, and queue one private message per eligible member.
        </p>
        <BroadcastGroupsPanel
          groups={groups}
          members={broadcastMembers}
          templates={broadcastTemplates}
          templateError={broadcastTemplateError}
        />
      </div>
    </div>
  );
}
