import type { PreviewSegment } from "@/features/communications/broadcast-ui";
import type { ReactNode } from "react";

function messageText(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /https?:\/\/[^\s<>]+|(?<!\w)([*_~])([^\n]+?)\1(?!\w)|`{3}([\s\S]+?)`{3}/gu;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(offset, match.index));
    const [token, marker, content, code] = match;
    if (code !== undefined) parts.push(<code key={match.index}>{code}</code>);
    else if (marker === "*") parts.push(<strong key={match.index}>{content}</strong>);
    else if (marker === "_") parts.push(<em key={match.index}>{content}</em>);
    else if (marker === "~") parts.push(<s key={match.index}>{content}</s>);
    else {
      const href = token.replace(/[.,!?;]+$/, "");
      parts.push(<a key={match.index} href={href} target="_blank" rel="noopener noreferrer" className="underline">{href}</a>, token.slice(href.length));
    }
    offset = match.index + token.length;
  }
  parts.push(text.slice(offset));
  return parts;
}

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
  formatted = false,
  emptyMessage = "Choose a message to see how it will look.",
}: {
  /** null while no template is chosen. */
  segments: PreviewSegment[] | null;
  /** Whose details the sample values come from. */
  asMember?: string | null;
  formatted?: boolean;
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
                  <span key={index}>{formatted ? messageText(segment.text) : segment.text}</span>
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
