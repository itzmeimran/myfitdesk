import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import {
  listBulkReminderCandidates,
  summarizeBulkCandidates,
  getBulkMessageTemplates,
  getChannelAvailability,
  listRecentBulkRuns,
} from "@/features/communications/queries";
import { BulkCommunicationsBoard } from "@/features/communications/components/BulkCommunicationsBoard";
import type { BulkReminderCategory } from "@/core/membership/status";

export default async function CommunicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));

  if (!ctx.currentBranch) {
    return <div className="px-4 py-10 text-center text-sm text-mute">No branch to send reminders for yet.</div>;
  }

  if (ctx.role !== "owner") {
    return (
      <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
        <h1 className="font-display text-[22px] tracking-[-0.02em]">Bulk Reminders</h1>
        <div className="flex flex-col items-center gap-2 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-base">Owner-only</span>
          <p className="text-[12px] text-mute">Bulk member communication is available to the gym owner only.</p>
        </div>
      </div>
    );
  }

  const supabase = await createClient();
  const [candidatesByCategory, templates, availability, recentRuns] = await Promise.all([
    listBulkReminderCandidates(
      supabase,
      ctx.organization.id,
      ctx.currentBranch.id,
      ctx.currentBranch.timezone,
      ctx.organization.grace_period_days,
    ),
    getBulkMessageTemplates(supabase, ctx.organization.id),
    getChannelAvailability(supabase, ctx.organization.id),
    listRecentBulkRuns(supabase, ctx.organization.id),
  ]);

  const counts = Object.fromEntries(
    (Object.keys(candidatesByCategory) as BulkReminderCategory[]).map((category) => [
      category,
      summarizeBulkCandidates(candidatesByCategory[category]),
    ]),
  ) as Record<BulkReminderCategory, { total: number; eligible: number }>;

  return (
    <div className="flex flex-col gap-5 px-4 py-5 md:px-8 md:py-8">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-[22px] tracking-[-0.02em]">Bulk Reminders</h1>
        <p className="text-[12px] text-mute">
          Send a renewal reminder by SMS or WhatsApp to every member who is due, expiring soon, or already expired
          on {ctx.currentBranch.name}.
        </p>
      </div>
      <BulkCommunicationsBoard
        counts={counts}
        availability={availability}
        templates={templates}
        recentRuns={recentRuns}
        gymName={ctx.organization.name}
        branchName={ctx.currentBranch.name}
      />
    </div>
  );
}
