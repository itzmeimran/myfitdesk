"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { Badge, type BadgeTone } from "@/components/Badge";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { EmptyState } from "@/components/EmptyState";
import { Sheet } from "@/components/Sheet";
import { FilterTabs } from "@/components/Tabs";
import { BTN_SECONDARY, BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import { CancelIcon, CalendarIcon, NextIcon, WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { BulkRunRow, BulkRunStatus, CommunicationGroup } from "@/features/communications/queries";
import { cancelBroadcastCampaign } from "@/features/communications/broadcast-actions";
import { getBroadcastRunDetail, type BroadcastRunDetail } from "@/features/communications/broadcast-run-actions";
import { BULK_CATEGORY_LABELS } from "@/features/communications/templates";
import { formatMoment, humanizeTemplateName, pluralize } from "@/features/communications/broadcast-ui";

export type ActivityTab = "upcoming" | "history";

const STATUS: Record<BulkRunStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "neutral" },
  scheduled: { label: "Scheduled", tone: "neutral" },
  queuing: { label: "Preparing", tone: "neutral" },
  running: { label: "Sending", tone: "warning" },
  completed: { label: "Completed", tone: "success" },
  partially_failed: { label: "Partly failed", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

const CATEGORY_TITLE = {
  due: "Renewal due reminder",
  expiring_soon: "Expiring soon reminder",
  expired: "Expired membership reminder",
} as const;

function runTitle(run: BulkRunRow): string {
  if (run.category === "broadcast") return run.templateName ? humanizeTemplateName(run.templateName) : "Broadcast";
  return CATEGORY_TITLE[run.category];
}

function runAudience(run: BulkRunRow, groups: CommunicationGroup[]): string {
  if (run.category === "broadcast") return groups.find((g) => g.id === run.groupId)?.name ?? "Saved audience";
  return BULK_CATEGORY_LABELS[run.category];
}

function runCounts(run: BulkRunRow): string {
  const parts = [`${run.sentCount.toLocaleString("en-IN")} sent`];
  if (run.failedCount > 0) parts.push(`${run.failedCount.toLocaleString("en-IN")} failed`);
  if (run.skippedNoPhoneCount > 0) parts.push(`${run.skippedNoPhoneCount.toLocaleString("en-IN")} skipped`);
  return parts.join(" · ");
}

/**
 * Section 3 — what's waiting and what already happened. Upcoming lists
 * scheduled campaigns with a Cancel; History lists everything else and opens a
 * detail sheet. There is deliberately no "Edit" on an upcoming broadcast: it
 * would mean changing a campaign the scheduler may claim at any minute, so the
 * honest way to change one is to cancel it and schedule a new one.
 */
export function BroadcastActivitySection({
  upcoming,
  history,
  groups,
  tab,
  onTabChange,
}: {
  upcoming: BulkRunRow[];
  history: BulkRunRow[];
  groups: CommunicationGroup[];
  tab: ActivityTab;
  onTabChange: (tab: ActivityTab) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [cancelTarget, setCancelTarget] = useState<BulkRunRow | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [detailRun, setDetailRun] = useState<BulkRunRow | null>(null);

  async function confirmCancel() {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const result = await cancelBroadcastCampaign(cancelTarget.id);
      if (!result.ok) return toast.error(result.error);
      toast.success("Broadcast cancelled. Nothing was sent or charged.");
      setCancelTarget(null);
      router.refresh();
    } catch {
      toast.error("Couldn't cancel the broadcast. Check your connection and try again.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <FilterTabs<ActivityTab>
        ariaLabel="Broadcast activity"
        value={tab}
        onChange={onTabChange}
        panelId="broadcast-activity-panel"
        className="max-w-sm"
        items={[
          { value: "upcoming", label: "Upcoming", count: upcoming.length },
          { value: "history", label: "History", count: history.length },
        ]}
      />

      <div id="broadcast-activity-panel" role="tabpanel" aria-label={tab === "upcoming" ? "Upcoming broadcasts" : "Broadcast history"}>
        {tab === "upcoming" ? (
          upcoming.length === 0 ? (
            <EmptyState
              icon={CalendarIcon}
              padding="md"
              title="No scheduled broadcasts"
              body="Scheduled broadcasts will appear here."
            />
          ) : (
            <ul className="divide-y divide-line border-y-[1.5px] border-line">
              {upcoming.map((run) => (
                <li key={run.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="truncate text-[13.5px] font-bold">{runTitle(run)}</p>
                    <p className="mt-0.5 truncate text-[11.5px] text-mute">{runAudience(run, groups)}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px]">
                      <span className="font-semibold">
                        {run.scheduledAt ? formatMoment(run.scheduledAt, run.timezone) : "Scheduled"}
                      </span>
                      <span className="text-mute">· {pluralize(run.totalRecipients, "recipient")}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCancelTarget(run)}
                    aria-label={`Cancel the ${runTitle(run)} broadcast`}
                    className={BTN_SECONDARY_SM}
                  >
                    <CancelIcon size={ICON_SIZE.button} aria-hidden />
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : history.length === 0 ? (
          <EmptyState
            icon={WhatsAppIcon}
            padding="md"
            title="No broadcast history"
            body="Your sent broadcasts will appear here."
          />
        ) : (
          <ul className="divide-y divide-line border-y-[1.5px] border-line">
            {history.map((run) => {
              const status = STATUS[run.status];
              return (
                <li key={run.id}>
                  <button
                    type="button"
                    onClick={() => setDetailRun(run)}
                    aria-label={`Open details for ${runTitle(run)}, ${status.label}`}
                    className="group flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-1 py-4 text-left transition-colors hover:bg-sand/50 focus-visible:bg-sand/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink"
                  >
                    <span className="min-w-0 flex-1 basis-56">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-bold">{runTitle(run)}</span>
                        {run.channel === "sms" ? <Badge>SMS</Badge> : null}
                      </span>
                      <span className="mt-0.5 block truncate text-[11.5px] text-mute">
                        {runAudience(run, groups)} · {formatMoment(run.completedAt ?? run.createdAt, run.timezone)}
                      </span>
                      <span className="mt-1 block text-[12px] text-ink">{runCounts(run)}</span>
                      {run.status === "failed" && run.errorMessage ? (
                        <span className="mt-1 block text-[11px] text-accent">{run.errorMessage}</span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-3">
                      <Badge tone={status.tone}>{status.label}</Badge>
                      <NextIcon size={ICON_SIZE.button} aria-hidden className="text-mute3 transition-colors group-hover:text-ink" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmSheet
        open={cancelTarget !== null}
        onClose={() => (cancelling ? undefined : setCancelTarget(null))}
        eyebrow="Scheduled broadcast"
        title="Cancel this broadcast?"
        cancelLabel="Keep scheduled"
        confirmLabel="Cancel broadcast"
        pendingLabel="Cancelling…"
        icon={CancelIcon}
        pending={cancelling}
        onConfirm={confirmCancel}
      >
        <p>
          {cancelTarget ? (
            <>
              <strong className="text-ink">{runTitle(cancelTarget)}</strong> to {runAudience(cancelTarget, groups)}
              {cancelTarget.scheduledAt ? <>, due {formatMoment(cancelTarget.scheduledAt, cancelTarget.timezone)},</> : null} won&apos;t be
              sent. No credits have been used for it. To change it, cancel it and schedule a new one.
            </>
          ) : null}
        </p>
      </ConfirmSheet>

      {detailRun ? <RunDetailSheet run={detailRun} audience={runAudience(detailRun, groups)} onClose={() => setDetailRun(null)} /> : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-1 border-[1.5px] border-line px-3 py-2.5">
      <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute2">{label}</span>
      <span className="font-display text-[20px] leading-none tabular-nums">{value.toLocaleString("en-IN")}</span>
    </div>
  );
}

type DetailState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; detail: BroadcastRunDetail };

function RunDetailSheet({ run, audience, onClose }: { run: BulkRunRow; audience: string; onClose: () => void }) {
  const [state, setState] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getBroadcastRunDetail(run.id)
      .then((result) => {
        if (cancelled) return;
        setState(result.ok ? { status: "ready", detail: result.detail } : { status: "error", message: result.error });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", message: "Couldn't load the delivery details. Check your connection and try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [run.id, attempt]);

  const status = STATUS[run.status];
  const delivery = state.status === "ready" ? state.detail.delivery : null;
  const skipped = run.skippedNoPhoneCount + (delivery?.skipped ?? 0);

  return (
    <Sheet open onClose={onClose} eyebrow="Broadcast details" title={runTitle(run)}>
      <dl className="divide-y divide-line border-y-[1.5px] border-line text-[12.5px]">
        <div className="flex items-center justify-between gap-4 py-2.5">
          <dt className="text-mute">Status</dt>
          <dd>
            <Badge tone={status.tone}>{status.label}</Badge>
          </dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-mute">Audience</dt>
          <dd className="min-w-0 truncate font-semibold">{audience}</dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-mute">Channel</dt>
          <dd className="font-semibold">{run.channel === "whatsapp" ? "WhatsApp" : "SMS"}</dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-mute">{run.status === "completed" || run.completedAt ? "Finished" : "Started"}</dt>
          <dd className="font-semibold">{formatMoment(run.completedAt ?? run.createdAt, run.timezone)}</dd>
        </div>
        <div className="flex justify-between gap-4 py-2.5">
          <dt className="text-mute">Total recipients</dt>
          <dd className="font-semibold">{run.totalRecipients.toLocaleString("en-IN")}</dd>
        </div>
        {run.channel === "whatsapp" ? (
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-mute">Credits used</dt>
            <dd className="font-semibold">{run.creditsConsumed.toLocaleString("en-IN")}</dd>
          </div>
        ) : null}
      </dl>

      {state.status === "loading" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-busy aria-label="Loading delivery details">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="skeleton-shimmer h-[62px]" />
          ))}
        </div>
      ) : state.status === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-3 text-[12px] text-accent">
          <p>{state.message}</p>
          <button
            type="button"
            onClick={() => {
              setState({ status: "loading" });
              setAttempt((n) => n + 1);
            }}
            className={BTN_SECONDARY}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Sent" value={delivery?.sent ?? run.sentCount} />
            {delivery ? (
              <>
                <Stat label="Delivered" value={delivery.delivered} />
                <Stat label="Read" value={delivery.read} />
              </>
            ) : null}
            <Stat label="Failed" value={delivery?.failed ?? run.failedCount} />
            <Stat label="Skipped" value={skipped} />
            {delivery && delivery.waiting > 0 ? <Stat label="Still waiting" value={delivery.waiting} /> : null}
          </div>
          {delivery === null ? (
            <p className="text-[11.5px] text-mute">Delivery and read receipts aren&apos;t tracked for SMS.</p>
          ) : null}
          {state.detail.failureReasons.length > 0 ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">Why messages failed</h3>
              <ul className="divide-y divide-line border-y-[1.5px] border-line text-[12px]">
                {state.detail.failureReasons.map((item) => (
                  <li key={item.reason} className="flex items-start justify-between gap-4 py-2.5">
                    <span className="min-w-0 break-words">{item.reason}</span>
                    <span className="flex-shrink-0 font-bold tabular-nums">{item.count.toLocaleString("en-IN")}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
      {run.status === "failed" && run.errorMessage ? (
        <p className="text-[12px] text-accent">{run.errorMessage}</p>
      ) : null}
    </Sheet>
  );
}
