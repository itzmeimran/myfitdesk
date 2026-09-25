"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SendIcon, WhatsAppIcon, SmsIcon, WarningIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { useToast } from "@/components/Toast";
import type { BulkReminderCategory } from "@/core/membership/status";
import { BULK_CATEGORIES, BULK_CATEGORY_LABELS, BULK_CATEGORY_HINTS } from "@/features/communications/templates";
import type { BulkCategoryCounts, ChannelAvailability, BulkMessageTemplates, BulkRunRow } from "@/features/communications/queries";
import { cancelBroadcastCampaign } from "@/features/communications/broadcast-actions";
import { SendBulkMessageSheet } from "./SendBulkMessageSheet";
import { TemplatesEditor } from "./TemplatesEditor";

export function BulkCommunicationsBoard({
  counts,
  availability,
  templates,
  recentRuns,
  gymName,
  branchName,
  whatsappCredits,
}: {
  counts: Record<BulkReminderCategory, BulkCategoryCounts>;
  availability: ChannelAvailability;
  templates: BulkMessageTemplates;
  recentRuns: BulkRunRow[];
  gymName: string;
  branchName: string;
  whatsappCredits: { balance: number; rate: number };
}) {
  const [openCategory, setOpenCategory] = useState<BulkReminderCategory | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {BULK_CATEGORIES.map((category) => (
          <CategoryCard
            key={category}
            category={category}
            counts={counts[category]}
            onSend={() => setOpenCategory(category)}
          />
        ))}
      </div>

      <TemplatesEditor templates={templates} />

      <RecentRunsList runs={recentRuns} />

      {openCategory ? (
        <SendBulkMessageSheet
          open
          onClose={() => setOpenCategory(null)}
          category={openCategory}
          categoryLabel={BULK_CATEGORY_LABELS[openCategory]}
          total={counts[openCategory].total}
          eligible={counts[openCategory].eligible}
          availability={{
            whatsapp: availability.whatsapp[openCategory],
            sms: availability.sms[openCategory],
          }}
          messageTemplate={templates[openCategory]}
          gymName={gymName}
          branchName={branchName}
          whatsappCredits={whatsappCredits}
        />
      ) : null}
    </div>
  );
}

function CategoryCard({
  category,
  counts,
  onSend,
}: {
  category: BulkReminderCategory;
  counts: BulkCategoryCounts;
  onSend: () => void;
}) {
  return (
    <div className="flex flex-col gap-2.5 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute">
        {BULK_CATEGORY_LABELS[category]}
      </span>
      <span className="font-display text-[32px] leading-none">{counts.total}</span>
      <p className="min-h-[30px] text-[11px] text-mute">{BULK_CATEGORY_HINTS[category]}</p>
      {counts.total > 0 && counts.eligible < counts.total ? (
        <span className="flex items-center gap-1 text-[10.5px] text-accent">
          <WarningIcon size={12} aria-hidden />
          {counts.total - counts.eligible} with no mobile number
        </span>
      ) : null}
      <button
        type="button"
        disabled={counts.total === 0}
        onClick={onSend}
        className="press-scale mt-1 flex min-h-[42px] items-center justify-center gap-2 border-[1.5px] border-ink text-[12px] font-bold text-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-40"
      >
        <SendIcon size={ICON_SIZE.button} aria-hidden />
        Send message
      </button>
    </div>
  );
}

const STATUS_LABEL: Record<BulkRunRow["status"], string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  queuing: "Preparing…",
  running: "Sending…",
  completed: "Completed",
  partially_failed: "Partially failed",
  failed: "Failed",
  cancelled: "Cancelled",
};

const CANCELLABLE_STATUSES: BulkRunRow["status"][] = ["scheduled", "queuing", "running"];

function RecentRunsList({ runs }: { runs: BulkRunRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();

  if (runs.length === 0) {
    return (
      <div className="border-[1.5px] border-line px-4 py-8 text-center text-[12px] text-mute">
        No bulk reminders sent yet.
      </div>
    );
  }

  function cancel(runId: string) {
    startTransition(async () => {
      const result = await cancelBroadcastCampaign(runId);
      if (!result.ok) return toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <h2 className="font-display text-[15px]">Recent sends &amp; scheduled campaigns</h2>
      <div className="flex flex-col gap-1.5">
        {runs.map((run) => {
          const Icon = run.channel === "whatsapp" ? WhatsAppIcon : SmsIcon;
          const isCancellable = CANCELLABLE_STATUSES.includes(run.status);
          return (
            <div key={run.id} className="flex flex-col gap-2 border-[1.5px] border-line px-3.5 py-2.5 sm:flex-row sm:items-center sm:gap-3">
              <Icon size={ICON_SIZE.nav} className="flex-shrink-0 text-mute" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-[12.5px] font-bold">
                  {run.category === "broadcast" ? (run.templateName ?? "Broadcast") : BULK_CATEGORY_LABELS[run.category]} · {run.channel === "whatsapp" ? "WhatsApp" : "SMS"}
                </span>
                <span className="text-[10.5px] text-mute">
                  {run.status === "scheduled" && run.scheduledAt
                    ? `Scheduled for ${new Date(run.scheduledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} (${run.timezone})`
                    : new Date(run.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                </span>
                {run.status === "failed" && run.errorMessage ? (
                  <span className="text-[10px] text-accent">{run.errorMessage}</span>
                ) : null}
              </div>
              <div className="flex flex-shrink-0 items-center gap-2 text-right text-[11px]">
                {run.status === "scheduled" ? (
                  <span className="text-ink">
                    {run.totalRecipients} recipient{run.totalRecipients === 1 ? "" : "s"}
                    {run.creditsRequired ? ` · ~${run.creditsRequired.toLocaleString("en-IN")} credits` : ""}
                  </span>
                ) : (
                  <>
                    <span className="text-ink">
                      {run.sentCount}/{run.totalRecipients} sent
                    </span>
                    {run.failedCount > 0 ? <span className="text-accent">{run.failedCount} failed</span> : null}
                  </>
                )}
                <span className="text-mute">{STATUS_LABEL[run.status]}</span>
                {isCancellable ? (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => cancel(run.id)}
                    className="press-scale border-[1.5px] border-ink px-2 py-1 text-[10px] font-bold text-ink disabled:opacity-40"
                  >
                    Cancel
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
