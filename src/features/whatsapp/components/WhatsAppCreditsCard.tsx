import Link from "next/link";
import { WhatsAppIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { LOW_WHATSAPP_CREDIT_THRESHOLD } from "@/features/dashboard/alerts";
import type { WhatsAppConnectionMode } from "@/features/whatsapp/connection-status";

/**
 * Overview's "WhatsApp credits" card — shown only once a gym has ever
 * actually bought credits (`purchasedTotal > 0`, checked by the caller), so
 * a gym that has never touched WhatsApp billing isn't nagged about a
 * balance it was never going to have. The low/exhausted *alert* already
 * lives in `OverviewAlerts`; this is the quieter, always-there-once-relevant
 * summary of where the balance actually stands — same relationship
 * `CollectedCard` has to the "payments awaiting confirmation" alert.
 *
 * `mode` is `resolveWhatsAppConnectionStatus`'s own three-way answer, not a
 * raw `integration.status` check — a gym sending through MyFitDesk's managed
 * number (which owning credits at all implies) reads as genuinely
 * "Connected", not "Not connected" just because it has no WABA of its own.
 *
 * **`mode === "none"` here is a different, worse case than "never bought
 * credits"** — this card only renders once `purchasedTotal > 0`, so landing
 * in "none" means real money bought credits that cannot currently be used
 * at all (no WABA connected, and MyFitDesk's own managed sender isn't
 * configured on this deployment). That is not a quiet footnote: the balance
 * itself is styled accent and the message says plainly that nothing will
 * send, rather than the same muted "Not connected" a gym that's never
 * touched WhatsApp would also see.
 */
export function WhatsAppCreditsCard({
  balance,
  purchasedTotal,
  usedTotal,
  mode,
  businessName,
  href,
}: {
  balance: number;
  purchasedTotal: number;
  usedTotal: number;
  mode: WhatsAppConnectionMode;
  businessName: string | null;
  href: string;
}) {
  const low = balance > 0 && balance <= LOW_WHATSAPP_CREDIT_THRESHOLD;
  const exhausted = balance === 0;
  const stranded = mode === "none";

  return (
    <Link
      href={href}
      className={`flex flex-col gap-3 border-[1.5px] p-3.5 transition-colors hover:border-ink ${
        stranded ? "border-accent bg-accent/8" : "border-line"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
          <WhatsAppIcon size={ICON_SIZE.button} aria-hidden />
          WhatsApp credits
        </span>
        <span className="text-[10.5px] font-bold text-accent">{stranded ? "Fix this →" : "Manage →"}</span>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span
            className={`font-display text-[25px] leading-none tracking-[-0.02em] ${
              stranded || exhausted || low ? "text-accent" : ""
            }`}
          >
            {balance}
          </span>
          <span className="text-[9.5px] text-mute">
            {stranded
              ? "credits — can't be used"
              : exhausted
                ? "credits — top up to keep sending"
                : low
                  ? "credits — running low"
                  : "credits left"}
          </span>
        </div>
        <div className="flex gap-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-[13px] font-bold tabular-nums">{purchasedTotal}</span>
            <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-mute">Purchased</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[13px] font-bold tabular-nums">{usedTotal}</span>
            <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-mute">Used</span>
          </div>
        </div>
      </div>
      <p className={stranded ? "text-[10.5px] font-bold text-accent" : "text-[10.5px] text-mute"}>
        {mode === "own_waba"
          ? businessName
            ? `Connected · ${businessName}`
            : "Connected · your own WhatsApp Business number"
          : mode === "managed"
            ? "Connected · sending via MyFitDesk"
            : "Sending isn't set up — nothing will go out until it is"}
      </p>
    </Link>
  );
}
