import { PendingLink } from "@/components/NavigationPending";
import { BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import type { AttentionItem } from "../../overview-logic";

/** `#anchor` links jump within this page; everything else is a real
 * navigation and goes through PendingLink for the shared loading feedback. */
function ActionLink({ href, label }: { href: string; label: string }) {
  if (href.startsWith("#")) {
    return (
      <a href={href} className={BTN_SECONDARY_SM}>
        {label}
      </a>
    );
  }
  return (
    <PendingLink href={href} className={BTN_SECONDARY_SM}>
      {label}
    </PendingLink>
  );
}

/**
 * Only rendered when something genuinely needs the owner. `allClear` is true
 * only when every data section loaded and nothing is wrong — if a section
 * couldn't be read we say nothing rather than claim all is well.
 */
export function AttentionNeeded({ items, allClear }: { items: AttentionItem[]; allClear: boolean }) {
  if (items.length === 0) {
    if (!allClear) return null;
    return (
      <p className="flex items-center gap-2 text-[12px] font-semibold text-positive">
        <span aria-hidden className="h-2 w-2 flex-shrink-0 bg-positive" />
        All clear — nothing needs your attention.
      </p>
    );
  }

  const hasBad = items.some((item) => item.tone === "bad");

  return (
    <section
      aria-label="Attention needed"
      className={`flex flex-col border-[1.5px] ${hasBad ? "border-accent" : "border-warning"}`}
    >
      <h2
        className={`px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.14em] ${
          hasBad ? "bg-accent text-on-accent" : "bg-warning text-on-warning"
        }`}
      >
        Attention needed
      </h2>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-2.5 border-b-[1.5px] border-line px-3.5 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <span
                aria-hidden
                className={`mt-[5px] h-2 w-2 flex-shrink-0 ${item.tone === "bad" ? "bg-accent" : "bg-warning"}`}
              />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[13px] font-bold text-ink">{item.title}</span>
                {item.detail ? <span className="text-[11.5px] leading-snug text-mute">{item.detail}</span> : null}
              </div>
            </div>
            {item.action ? <ActionLink href={item.action.href} label={item.action.label} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
