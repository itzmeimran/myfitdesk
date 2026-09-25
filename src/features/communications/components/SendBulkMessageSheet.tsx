"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { AsyncButton } from "@/components/AsyncButton";
import { SendIcon, WhatsAppIcon, SmsIcon, ConfirmIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { BulkReminderCategory } from "@/core/membership/status";
import { startBulkCommunication, processBulkCommunicationBatch } from "@/features/communications/actions";
import { renderBulkMessage } from "@/features/communications/templates";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { drainWhatsAppQueueNow } from "@/app/dashboard/whatsapp/retry-actions";

type Channel = "sms" | "whatsapp";

const POLL_MS = 1500;

export function SendBulkMessageSheet({
  open,
  onClose,
  category,
  categoryLabel,
  total,
  eligible,
  availability,
  messageTemplate,
  gymName,
  branchName,
  whatsappCredits,
}: {
  open: boolean;
  onClose: () => void;
  category: BulkReminderCategory;
  categoryLabel: string;
  total: number;
  eligible: number;
  availability: { whatsapp: boolean; sms: boolean };
  messageTemplate: string;
  gymName: string;
  branchName: string;
  /** Real balance + real per-message rate (whatsapp_credit_rates), so the
   * precheck below can never disagree with what a send will actually cost —
   * spec section 9's "Required/Available/Remaining After Campaign" and
   * section 13's "one source of truth for pricing". Not needed for the SMS
   * channel, which doesn't spend MyFitDesk WhatsApp credits at all. */
  whatsappCredits: { balance: number; rate: number };
}) {
  const router = useRouter();
  const toast = useToast();
  const anyChannel = availability.whatsapp || availability.sms;
  const [channel, setChannel] = useState<Channel>(availability.whatsapp ? "whatsapp" : "sms");
  const requiredCredits = channel === "whatsapp" ? eligible * whatsappCredits.rate : 0;
  const insufficientCredits = channel === "whatsapp" && requiredCredits > whatsappCredits.balance;
  // Same category -> template mapping startBulkCommunication/sendOne use
  // server-side (features/communications/actions.ts) — for display only.
  const whatsappTemplateName =
    category === "due"
      ? WHATSAPP_TEMPLATES.membership_due.name
      : category === "expired"
        ? WHATSAPP_TEMPLATES.membership_expired.name
        : WHATSAPP_TEMPLATES.membership_expiry.name;
  const [step, setStep] = useState<"confirm" | "sending" | "done">("confirm");
  const [startError, setStartError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ sent: 0, failed: 0, pending: total, total });
  const runIdRef = useRef<string | null>(null);
  const pollingRef = useRef(false);

  // The parent only mounts this component while a category is actually
  // open (see BulkCommunicationsBoard's `{openCategory ? <...> : null}`)
  // rather than toggling an `open` prop on a permanently-mounted instance,
  // so every open is a fresh mount — the useState initializers above already
  // give a clean "confirm" step, no need to reset anything in an effect.

  useEffect(() => {
    if (step !== "sending" || !runIdRef.current || pollingRef.current) return;
    pollingRef.current = true;
    let cancelled = false;

    const tick = async () => {
      const runId = runIdRef.current;
      if (!runId || cancelled) return;
      const result = await processBulkCommunicationBatch(runId);
      if (cancelled) return;
      if ("error" in result) {
        toast.error(result.error);
        pollingRef.current = false;
        setStep("done");
        return;
      }
      setProgress({ sent: result.sent, failed: result.failed, pending: result.pending, total: result.total });
      if (result.done) {
        pollingRef.current = false;
        setStep("done");
        router.refresh();
        toast.success(
          result.failed > 0
            ? `Sent ${result.sent} of ${result.total}. ${result.failed} failed.`
            : `Sent to all ${result.sent} member${result.sent === 1 ? "" : "s"}.`,
        );
      } else {
        window.setTimeout(tick, POLL_MS);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      pollingRef.current = false;
    };
  }, [step, router, toast]);

  const previewVars = {
    memberName: "Member Name",
    gymName,
    branchName,
    expiryDate: "12 Sep 2026",
    planName: "Plan Name",
  };

  async function handleStart() {
    setStartError(null);
    const result = await startBulkCommunication({ category, channel });
    if (!result.ok) {
      setStartError(result.error);
      return;
    }
    runIdRef.current = result.runId;
    setProgress({ sent: 0, failed: 0, pending: result.total, total: result.total });
    if (channel === "whatsapp") {
      // Send this batch right away rather than leaving it queued for the
      // once-daily cron — otherwise the run sits 'running' for hours and
      // blocks the next same-category WhatsApp send on
      // bulk_communication_runs_one_active.
      const drain = await drainWhatsAppQueueNow();
      router.refresh();
      toast.success(
        drain.ok && drain.summary.sent >= result.total
          ? `Sent to all ${result.total} member${result.total === 1 ? "" : "s"}.`
          : drain.ok && drain.summary.sent > 0
            ? `Queued ${result.total} WhatsApp message${result.total === 1 ? "" : "s"}. ${drain.summary.sent} sent so far — the rest continue automatically.`
            : `Queued ${result.total} WhatsApp message${result.total === 1 ? "" : "s"}. Delivery continues in the background.`,
      );
      onClose();
      return;
    }
    setStep("sending");
  }

  return (
    <Sheet open={open} onClose={step === "sending" ? () => {} : onClose} eyebrow="Bulk reminder" title={categoryLabel}>
      {!anyChannel ? (
        <div className="flex flex-col gap-3">
          <p className="text-[12.5px] text-mute">
            No messaging channel is set up yet. Connect WhatsApp or configure an SMS template for this category in
            Settings, then come back here.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] items-center justify-center border-[1.5px] border-ink text-[12.5px] font-bold text-ink hover:bg-ink hover:text-paper"
          >
            Close
          </button>
        </div>
      ) : step === "confirm" ? (
        <div className="flex flex-col gap-3.5">
          <div className="flex gap-2">
            {availability.whatsapp ? (
              <ChannelChip active={channel === "whatsapp"} onClick={() => setChannel("whatsapp")} icon={WhatsAppIcon} label="WhatsApp" />
            ) : null}
            {availability.sms ? (
              <ChannelChip active={channel === "sms"} onClick={() => setChannel("sms")} icon={SmsIcon} label="SMS" />
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">Message preview</span>
            <p className="border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink">
              {renderBulkMessage(messageTemplate, previewVars)}
            </p>
          </div>

          <div className="border-[1.5px] border-line px-3 py-2.5 text-[12.5px] text-ink">
            You&apos;re about to send this message to <strong>{eligible}</strong> {categoryLabel.toLowerCase()}
            {eligible !== total ? (
              <>
                {" "}
                <span className="text-mute">
                  ({total - eligible} of {total} have no mobile number on file and will be skipped)
                </span>
              </>
            ) : null}
            .
          </div>

          {channel === "whatsapp" ? (
            <div className={`flex flex-col gap-1.5 border-[1.5px] px-3 py-2.5 text-[12px] ${insufficientCredits ? "border-accent bg-accent/8" : "border-line"}`}>
              <div className="flex items-center justify-between">
                <span className="text-mute">Template</span>
                <span className="font-semibold text-ink">{whatsappTemplateName} · Utility</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-mute">Cost</span>
                <span className="font-semibold text-ink">{whatsappCredits.rate} credit{whatsappCredits.rate === 1 ? "" : "s"}/message</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-mute">Required credits</span>
                <span className="font-semibold text-ink">{requiredCredits.toLocaleString("en-IN")}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-mute">Available credits</span>
                <span className="font-semibold text-ink">{whatsappCredits.balance.toLocaleString("en-IN")}</span>
              </div>
              {insufficientCredits ? (
                <div className="flex items-center justify-between border-t border-accent/30 pt-1.5">
                  <span className="font-bold text-accent">Additional credits needed</span>
                  <span className="font-bold text-accent">{(requiredCredits - whatsappCredits.balance).toLocaleString("en-IN")}</span>
                </div>
              ) : (
                <div className="flex items-center justify-between border-t border-line pt-1.5">
                  <span className="text-mute">Remaining after this send</span>
                  <span className="font-semibold text-ink">{(whatsappCredits.balance - requiredCredits).toLocaleString("en-IN")}</span>
                </div>
              )}
            </div>
          ) : null}

          {insufficientCredits ? (
            <div className="flex flex-col gap-2">
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                Not enough WhatsApp credits to message everyone in this category. Recharge before sending.
              </p>
              <a
                href="/dashboard/whatsapp?tab=overview"
                className="press-scale flex min-h-[44px] items-center justify-center border-[1.5px] border-ink text-[12.5px] font-bold text-ink hover:bg-ink hover:text-paper"
              >
                Recharge Credits
              </a>
            </div>
          ) : (
            <>
              {startError ? (
                <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                  {startError}
                </p>
              ) : null}

              <AsyncButton
                onClick={handleStart}
                pendingLabel="Starting…"
                icon={SendIcon}
                className="min-h-[46px] w-full border-none bg-hi text-[13px] font-bold text-ink"
              >
                Send to {eligible} member{eligible === 1 ? "" : "s"}
              </AsyncButton>
            </>
          )}
        </div>
      ) : (
        <ProgressView step={step} progress={progress} onClose={onClose} />
      )}
    </Sheet>
  );
}

function ChannelChip({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof WhatsAppIcon;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-1 items-center justify-center gap-2 border-[1.5px] py-2.5 text-[12px] font-bold ${
        active ? "border-ink bg-ink text-paper" : "border-line text-ink"
      }`}
    >
      <Icon size={ICON_SIZE.button} aria-hidden />
      {label}
    </button>
  );
}

function ProgressView({
  step,
  progress,
  onClose,
}: {
  step: "sending" | "done";
  progress: { sent: number; failed: number; pending: number; total: number };
  onClose: () => void;
}) {
  const processed = progress.sent + progress.failed;
  const pct = progress.total > 0 ? Math.round((processed / progress.total) * 100) : 100;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <div className="h-2 w-full border-[1.5px] border-ink bg-paper">
          <div className="h-full bg-hi transition-all" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-[11px] text-mute">
          {step === "sending" ? `Sending… ${processed} of ${progress.total}` : "Done"}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label="Sent" value={progress.sent} />
        <Stat label="Failed" value={progress.failed} />
        <Stat label="Pending" value={progress.pending} />
      </div>

      {step === "done" ? (
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-[46px] items-center justify-center gap-2 border-none bg-hi text-[13px] font-bold text-ink"
        >
          <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
          Done
        </button>
      ) : (
        <p className="text-center text-[11px] text-mute">Keep this open until sending finishes.</p>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="border-[1.5px] border-line px-2 py-2.5">
      <div className="font-display text-[19px]">{value}</div>
      <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">{label}</div>
    </div>
  );
}
