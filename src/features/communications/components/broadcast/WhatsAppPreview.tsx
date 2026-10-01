import type { PreviewSegment } from "@/features/communications/broadcast-ui";

/**
 * The message as a member will read it. Filled variables render as ordinary
 * text; a variable the owner hasn't filled in yet renders as a bracketed,
 * highlighted placeholder (the brackets mean it still reads as "missing" with
 * colour taken away). Deliberately a plain bubble on a quiet ground — no phone
 * frame, no fake chat chrome.
 */
export function WhatsAppPreview({
  segments,
  asMember,
  emptyMessage = "Choose a message to see how it will look.",
}: {
  /** null while no template is chosen. */
  segments: PreviewSegment[] | null;
  /** Whose details the sample values come from. */
  asMember?: string | null;
  emptyMessage?: string;
}) {
  return (
    <div role="region" aria-label="Message preview" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">Preview</span>
        {asMember ? <span className="truncate text-[11px] text-mute">Shown as {asMember}</span> : null}
      </div>
      <div className="bg-ink/[0.06] p-4 sm:p-5">
        {segments ? (
          <div className="max-w-[94%] whitespace-pre-wrap break-words bg-paper px-3.5 py-3 text-[13px] leading-relaxed text-ink shadow-[0_1px_0_rgba(27,21,18,0.08)]">
            {segments.length === 0 ? (
              <span className="text-mute">This template has no text.</span>
            ) : (
              segments.map((segment, index) =>
                segment.kind === "missing" ? (
                  <span key={index} className="bg-hi/55 px-1 font-semibold text-ink">
                    [{segment.text}]
                  </span>
                ) : (
                  <span key={index}>{segment.text}</span>
                ),
              )
            )}
          </div>
        ) : (
          <p className="py-6 text-center text-[12px] text-mute">{emptyMessage}</p>
        )}
      </div>
    </div>
  );
}
