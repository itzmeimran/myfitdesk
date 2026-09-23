import type { HealthRow } from "../health";
import { STATUS_TONE_CLASS, type StatusTone } from "../status-labels";

/** ✅ / ⚠️ / ❌ are the spec's own vocabulary for this panel; "unknown" (a
 * dash) is this app's own honest addition for "no data yet" — a fresh
 * deployment or a gym that hasn't sent a message is not the same thing as a
 * failure, and showing a false ❌ for either would be worse than the literal
 * ask. */
const GLYPH: Record<StatusTone, string> = { ok: "✓", warn: "!", bad: "✕", unknown: "–" };

/**
 * Compact system-health list for the Overview tab (spec section 2). Plain
 * language only — no raw error codes, stack traces or infra details here;
 * this app has no separate "platform admin" role from the gym owner, so
 * there is nowhere more privileged to put that detail even if it existed.
 */
export function HealthPanel({ rows }: { rows: HealthRow[] }) {
  return (
    <div className="flex flex-col border-[1.5px] border-line">
      {rows.map((row) => (
        <div key={row.key} className="flex items-center gap-3 border-b-[1.5px] border-line px-3.5 py-2.5 last:border-b-0">
          <span
            aria-hidden
            className={`flex h-5 w-5 flex-shrink-0 items-center justify-center border-[1.5px] text-[10px] font-bold ${toneBorder(row.tone)} ${STATUS_TONE_CLASS[row.tone]}`}
          >
            {GLYPH[row.tone]}
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[12px] font-bold text-ink">{row.label}</span>
            <span className="truncate text-[11px] text-mute">{row.detail}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function toneBorder(tone: StatusTone): string {
  switch (tone) {
    case "ok":
      return "border-[#0a8a6f]";
    case "warn":
      return "border-[#c98a12]";
    case "bad":
      return "border-accent";
    default:
      return "border-mute3";
  }
}
