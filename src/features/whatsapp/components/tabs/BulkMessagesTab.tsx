import { createClient } from "@/core/db/server-client";
import {
  listBulkReminderCandidates,
  summarizeBulkCandidates,
  getBulkMessageTemplates,
  getChannelAvailability,
  listBroadcastActivity,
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
import { TemplatesEditor } from "@/features/communications/components/TemplatesEditor";
import { BroadcastWorkspace } from "@/features/communications/components/broadcast/BroadcastWorkspace";
import type { BulkReminderCategory } from "@/core/membership/status";
import { WarningIcon } from "@/core/ui/icons";
import { EmptyState } from "@/components/EmptyState";
import { SectionHeading } from "@/components/SectionHeading";
import { getLiveWhatsAppTemplateCatalog, type LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";

type BulkMessagesData = {
  counts: Record<BulkReminderCategory, BulkCategoryCounts>;
  templates: BulkMessageTemplates;
  availability: ChannelAvailability;
  upcoming: BulkRunRow[];
  history: BulkRunRow[];
  whatsappCredits: { balance: number; rate: number };
  groups: CommunicationGroup[];
  broadcastMembers: BroadcastMember[];
  broadcastMembersTruncated: boolean;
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
    const [candidatesByCategory, templates, availability, activity, groups, memberAudience, liveCatalog] = await Promise.all([
      listBulkReminderCandidates(supabase, organizationId, branchId, branchTimezone, gracePeriodDays),
      getBulkMessageTemplates(supabase, organizationId),
      getChannelAvailability(supabase, organizationId),
      listBroadcastActivity(supabase, organizationId, branchId),
      listCommunicationGroups(supabase, organizationId, branchId),
      listBranchMembersForBroadcast(supabase, organizationId, branchId, branchTimezone, gracePeriodDays),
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
        upcoming: activity.upcoming,
        history: activity.history,
        whatsappCredits: { balance, rate: utilityRate },
        groups,
        broadcastMembers: memberAudience.members,
        broadcastMembersTruncated: memberAudience.truncated,
        // Every template, not just the sendable ones: the composer lists the
        // rest with their status and the reason they can't be used, rather
        // than leaving an owner to wonder where a template went. Authentication
        // templates (one-time codes) are never a broadcast, so they're omitted.
        broadcastTemplates: liveCatalog.ok
          ? liveCatalog.templates.filter((template) => template.category !== "authentication")
          : [],
        broadcastTemplateError: liveCatalog.ok ? null : liveCatalog.error,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Something went wrong loading this screen." };
  }
}

/**
 * The Broadcast tab (previously /dashboard/communications, which redirects
 * here — see next.config.ts). One workspace in three steps — create an
 * audience, send it a message, review what happened — with the older
 * membership-status reminders folded in as quick-reminder chips. Same feature
 * underneath (src/features/communications/); this tab can never hand a raw
 * crash to the dashboard error boundary, because every query is inside
 * `loadBulkMessagesData`'s try/catch and a failure renders a retry state.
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
    return <EmptyState title="No branch selected" body="Choose a branch to send broadcasts for." />;
  }

  const result = await loadBulkMessagesData(organizationId, branchId, branchTimezone, gracePeriodDays);

  if (!result.ok) {
    return (
      <div className="fade-in flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
        <WarningIcon size={26} className="text-accent" aria-hidden />
        <span className="font-display text-base">Broadcasts could not be loaded</span>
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

  const data = result.data;

  return (
    <div className="flex flex-col gap-8">
      <SectionHeading label="WhatsApp broadcasts" note={branchName} />
      <BroadcastWorkspace
        groups={data.groups}
        members={data.broadcastMembers}
        membersTruncated={data.broadcastMembersTruncated}
        templates={data.broadcastTemplates}
        templateError={data.broadcastTemplateError}
        upcoming={data.upcoming}
        history={data.history}
        gymName={gymName}
        branchName={branchName}
        timezone={branchTimezone}
        reminders={{
          counts: data.counts,
          availability: data.availability,
          templates: data.templates,
          whatsappCredits: data.whatsappCredits,
        }}
      />

      <details className="group border-t-[1.5px] border-line pt-5">
        <summary className="flex min-h-[36px] cursor-pointer list-none items-center justify-between gap-3 text-[12px] font-bold text-mute marker:hidden hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-details-marker]:hidden">
          <span>Edit the wording of renewal reminders</span>
          <span aria-hidden className="text-mute3 transition-transform group-open:rotate-45">
            +
          </span>
        </summary>
        <div className="mt-4">
          <TemplatesEditor templates={data.templates} />
        </div>
      </details>
    </div>
  );
}
