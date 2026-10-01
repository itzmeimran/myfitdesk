"use client";

import { useId, useState } from "react";
import { Sheet } from "@/components/Sheet";
import { ButtonLabel } from "@/components/ButtonLabel";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/core/ui/button-styles";
import { SendIcon, WarningIcon, CalendarIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { BroadcastPreviewResult } from "@/features/communications/broadcast-actions";
import {
  LARGE_BROADCAST_THRESHOLD,
  describeSkipReasons,
  formatMoment,
  pluralize,
} from "@/features/communications/broadcast-ui";

export type ReviewSummary = {
  audienceName: string;
  templateTitle: string;
  mode: "now" | "schedule";
  scheduledAt: Date | null;
  timeZone: string;
};

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-[12px] text-mute">{label}</dt>
      <dd className={`min-w-0 text-right text-[13px] ${strong ? "font-display text-[18px] leading-none" : "font-semibold"}`}>{children}</dd>
    </div>
  );
}

/**
 * The last stop before anything is sent: who really receives it, why anyone
 * doesn't, what it costs in credits, and when. Sending is a deliberate second
 * click here, never a side effect of the form above; a large send asks for an
 * explicit tick first, and the button locks while the request is in flight.
 * Credits are shown as credits only — never converted to rupees.
 */
export function BroadcastReviewSheet({
  open,
  onClose,
  data,
  summary,
  sending,
  onSend,
  ctaTime,
}: {
  open: boolean;
  onClose: () => void;
  data: Extract<BroadcastPreviewResult, { ok: true }>;
  summary: ReviewSummary;
  sending: boolean;
  onSend: () => void;
  /** "2 Oct · 09:00 AM", for the scheduled button label. */
  ctaTime: string | null;
}) {
  const confirmId = useId();
  const [confirmedLarge, setConfirmedLarge] = useState(false);

  const scheduled = summary.mode === "schedule";
  const enoughCredits = data.requiredCredits <= data.availableCredits;
  const shortfall = data.requiredCredits - data.availableCredits;
  const large = data.eligible >= LARGE_BROADCAST_THRESHOLD;
  const needsConfirm = large && (enoughCredits || scheduled);
  const skipLines = describeSkipReasons(data.skipReasons);

  const ctaLabel = scheduled && ctaTime ? `Schedule for ${ctaTime}` : `Send to ${pluralize(data.eligible, "member")}`;

  return (
    <Sheet open={open} onClose={onClose} eyebrow="Review broadcast" title={scheduled ? "Ready to schedule?" : "Ready to send?"}>
      <dl className="divide-y divide-line border-y-[1.5px] border-line">
        <Row label="Audience">{summary.audienceName}</Row>
        <Row label="Message">{summary.templateTitle}</Row>
        <Row label="Delivery">
          {scheduled && summary.scheduledAt ? (
            <span className="inline-flex items-center gap-1.5">
              <CalendarIcon size={ICON_SIZE.button} aria-hidden className="text-mute" />
              {formatMoment(summary.scheduledAt.toISOString(), summary.timeZone)}
            </span>
          ) : (
            "Send now"
          )}
        </Row>
      </dl>

      <dl className="divide-y divide-line border-b-[1.5px] border-line">
        <Row label="Members in audience">{data.total.toLocaleString("en-IN")}</Row>
        <Row label="Will receive it" strong>
          {data.eligible.toLocaleString("en-IN")}
        </Row>
        <div className="py-2.5">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-[12px] text-mute">Skipped</dt>
            <dd className="text-[13px] font-semibold">{data.skipped.toLocaleString("en-IN")}</dd>
          </div>
          {skipLines.length > 0 ? (
            <ul className="mt-1.5 flex flex-col gap-0.5 text-[11.5px] text-mute">
              {skipLines.map((line) => (
                <li key={line}>· {line}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </dl>

      <dl className="divide-y divide-line border-b-[1.5px] border-line">
        <Row label="Credits required">{data.requiredCredits.toLocaleString("en-IN")}</Row>
        <Row label="Available credits">{data.availableCredits.toLocaleString("en-IN")}</Row>
      </dl>

      {scheduled ? (
        <p className="text-[11.5px] leading-relaxed text-mute">
          Nothing is reserved today. Members, opt-outs, the message&apos;s approval and your credits are all checked again at the
          scheduled time.
        </p>
      ) : null}

      {!enoughCredits ? (
        <div role="alert" className="flex gap-2 border-[1.5px] border-accent bg-accent/8 px-3 py-2.5 text-[12px] leading-relaxed text-accent">
          <WarningIcon size={ICON_SIZE.nav} aria-hidden className="mt-px flex-shrink-0" />
          <span>
            You need {shortfall.toLocaleString("en-IN")} more {shortfall === 1 ? "credit" : "credits"} to send this to everyone.
            {scheduled ? " You can still schedule it and add credits before then." : ""}
          </span>
        </div>
      ) : null}

      {needsConfirm ? (
        <label
          htmlFor={confirmId}
          className="flex cursor-pointer items-start gap-3 border-[1.5px] border-ink bg-sand/50 px-3 py-3 text-[12.5px] leading-relaxed"
        >
          <input
            id={confirmId}
            type="checkbox"
            checked={confirmedLarge}
            onChange={(event) => setConfirmedLarge(event.target.checked)}
            className="mt-0.5 h-[17px] w-[17px] flex-shrink-0 cursor-pointer accent-accent"
          />
          <span>
            You are about to {scheduled ? "schedule" : "send"}{" "}
            <strong>{pluralize(data.eligible, "WhatsApp message")}</strong> using{" "}
            <strong>{data.requiredCredits.toLocaleString("en-IN")} credits</strong>. I&apos;ve checked the audience and the message.
          </span>
        </label>
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} disabled={sending} className={`${BTN_SECONDARY} sm:min-w-[110px]`}>
          Back
        </button>
        {enoughCredits || scheduled ? (
          <button
            type="button"
            onClick={onSend}
            disabled={sending || (needsConfirm && !confirmedLarge)}
            className={`${BTN_PRIMARY} sm:min-w-[200px]`}
          >
            <ButtonLabel icon={scheduled ? CalendarIcon : SendIcon} pending={sending}>
              {sending ? (scheduled ? "Scheduling…" : "Sending…") : ctaLabel}
            </ButtonLabel>
          </button>
        ) : (
          <a href="/dashboard/whatsapp?tab=overview" className={`${BTN_PRIMARY} sm:min-w-[200px]`}>
            Add credits
          </a>
        )}
      </div>
    </Sheet>
  );
}
