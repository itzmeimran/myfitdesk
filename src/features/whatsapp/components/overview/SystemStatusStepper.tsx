import { SectionHeading } from "@/components/SectionHeading";
import type { HealthRow } from "../../health";
import type { SystemStatus } from "../../overview-logic";
import type { StatusTone } from "../../status-labels";
import { STATUS_TONE_CLASS } from "../../status-labels";
import { HealthPanel } from "../HealthPanel";

// The troubleshooting disclosure is an operator tool, not something a gym owner
// needs on their Overview. It's still fully wired (technicalRows is still
// passed in); flip this to bring it back.
const SHOW_TECHNICAL_DETAILS = false;

const GLYPH: Record<StatusTone, string> = { ok: "✓", warn: "!", bad: "✕", unknown: "–" };
const TONE_WORD: Record<StatusTone, string> = { ok: "Healthy", warn: "Warning", bad: "Problem", unknown: "Unknown" };
const NODE_CLASS: Record<StatusTone, string> = {
  ok: "bg-positive text-on-positive",
  warn: "bg-warning text-on-warning",
  bad: "bg-accent text-on-accent",
  unknown: "border-[1.5px] border-mute3 bg-paper text-mute",
};

/**
 * The owner-facing "is WhatsApp working" view: four plain-language steps on a
 * vertical rail, each coloured from a real signal (see buildSystemStatus).
 * The infrastructure detail — webhook, worker, expiry cron, queue depth —
 * isn't gone: it sits behind "View technical details" for troubleshooting,
 * rendered by the same HealthPanel that used to be the main view.
 */
export function SystemStatusStepper({
  status,
  technicalRows,
}: {
  /** null when the status facts couldn't be loaded at all. */
  status: SystemStatus | null;
  technicalRows: HealthRow[] | null;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3.5">
      <SectionHeading label="System status" />

      {status === null ? (
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          We couldn&apos;t check WhatsApp&apos;s status just now. Refresh the page to try again.
        </p>
      ) : (
        <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
          <ol className="flex flex-col">
            {status.steps.map((step, i) => {
              const last = i === status.steps.length - 1;
              return (
                <li key={step.key} className={`relative flex gap-3 ${last ? "" : "pb-4"}`}>
                  {last ? null : (
                    <span aria-hidden className="absolute bottom-0 left-[11px] top-6 w-px bg-line" />
                  )}
                  <span
                    className={`relative flex h-6 w-6 flex-shrink-0 items-center justify-center text-[11px] font-bold ${NODE_CLASS[step.tone]}`}
                  >
                    <span aria-hidden>{GLYPH[step.tone]}</span>
                    <span className="sr-only">{TONE_WORD[step.tone]}</span>
                  </span>
                  <div className="flex min-w-0 flex-col gap-0.5 pt-px">
                    <span className="text-[13px] font-bold leading-snug text-ink">{step.label}</span>
                    <span className="text-[11.5px] leading-snug text-mute">{step.detail}</span>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className={`border-t-[1.5px] border-line pt-3 text-[12px] font-bold ${STATUS_TONE_CLASS[status.overall]}`}>
            {status.summary}
          </p>
        </div>
      )}

      {SHOW_TECHNICAL_DETAILS && technicalRows ? (
        <details className="group">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-[11.5px] font-bold text-mute transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="text-[10px] transition-transform group-open:rotate-90">
              ▶
            </span>
            View technical details
          </summary>
          <div className="flex flex-col gap-2 pt-1">
            <HealthPanel rows={technicalRows} />
            <p className="text-[11px] leading-relaxed text-mute">
              For troubleshooting — webhook, automation worker, expiry scan and queue.
            </p>
          </div>
        </details>
      ) : null}
    </div>
  );
}
