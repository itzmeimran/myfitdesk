import Link from "next/link";
import type { WhatsAppIntegrationSummary, WhatsAppMessageRow } from "@/features/whatsapp/queries";
import type { WhatsAppConnectionStatus } from "@/features/whatsapp/connection-status";

const STATUS_LABEL: Record<WhatsAppMessageRow["status"], string> = {
  queued: "Queued",
  processing: "Sending…",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
  // Never attempted and never charged — out of credits, so nothing reached
  // Meta. Deliberately worded as its own thing rather than folded into
  // "Failed", which would read as a delivery problem.
  skipped: "Not sent",
};

/**
 * Settings → Communication → WhatsApp: a read-only summary that points at
 * Operations → WhatsApp (/dashboard/whatsapp), which is where WhatsApp lives
 * as of 2026-09-13. Credits, reminder settings, message history and health
 * are all on that page and deliberately *not* duplicated here.
 *
 * **`status` is `resolveWhatsAppConnectionStatus`'s own three-way answer,
 * not a raw `integration.status` check.** This card used to say "Not
 * connected yet — connect your gym's own WhatsApp Business number" for any
 * gym sending through MyFitDesk's managed number (the whole point of buying
 * credits), which is both wrong (messages genuinely send) and stale (the
 * WhatsApp module's own product decision no longer offers a "connect your
 * own number" flow from its UI at all — see OverviewTab.tsx's comment).
 *
 * Owner-only, matching the rest of this page (dashboard/settings/page.tsx
 * returns early for non-owners before this even renders). Never shown here:
 * access tokens — the props come from getWhatsAppIntegrationSummary(),
 * which doesn't select that column at all.
 */
export function WhatsAppSettingsCard({
  integration,
  recentMessages,
  status,
  purchasedCredits,
}: {
  integration: WhatsAppIntegrationSummary;
  recentMessages: WhatsAppMessageRow[];
  status: WhatsAppConnectionStatus;
  /** Total credits ever bought (`whatsapp_credit_balances.purchased_total`).
   * A gym that's never touched WhatsApp seeing "Not connected" is expected;
   * a gym that has real money in unusable credits seeing the exact same
   * grey, low-key message is not — see WhatsAppCreditsCard's own doc
   * comment for the same distinction on Overview. */
  purchasedCredits: number;
}) {
  const stranded = !status.canSend && purchasedCredits > 0;
  const errorState = status.mode === "none" && integration?.status === "error";
  const urgent = stranded || errorState;

  return (
    <div className={`flex flex-col gap-3 border-[1.5px] p-4 ${stranded ? "border-accent bg-accent/8" : "border-line"}`}>
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Communication — WhatsApp Business
      </span>

      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={`h-2 w-2 flex-shrink-0 rounded-full ${
            status.canSend ? "bg-positive" : urgent ? "bg-accent" : "bg-mute3"
          }`}
        />
        <span className={`text-[13px] font-bold ${status.canSend ? "text-positive" : urgent ? "text-accent" : ""}`}>
          {stranded ? "Credits can't be used" : status.label}
        </span>
      </div>
      <p className={`text-[12.5px] leading-relaxed ${stranded ? "font-medium text-accent" : "text-mute"}`}>
        {stranded
          ? `${purchasedCredits.toLocaleString("en-IN")} credits purchased, but sending isn't set up on this deployment — nothing will go out until it is.`
          : status.detail}
      </p>

      {status.mode === "own_waba" ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12.5px]">
          <Field label="Phone number" value={integration?.phoneNumberE164 ?? "—"} />
          <Field label="Business name" value={integration?.businessName ?? "—"} />
          <Field
            label="Connected"
            value={
              integration?.connectedAt
                ? new Date(integration.connectedAt).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : "—"
            }
          />
        </div>
      ) : null}

      {status.canSend && recentMessages.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t-[1.5px] border-line pt-3">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Recent messages</span>
          {recentMessages.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 text-[11.5px]">
              <span className="min-w-0 flex-1 truncate">{m.memberName ?? m.phoneNumberE164}</span>
              <span className="min-w-0 flex-1 truncate text-mute">{m.templateName ?? "—"}</span>
              <span className="flex-shrink-0 font-semibold">{STATUS_LABEL[m.status]}</span>
            </div>
          ))}
        </div>
      ) : null}

      <Link
        href="/dashboard/whatsapp"
        className="press-scale border-[1.5px] border-ink py-2.5 text-center text-[12px] font-bold uppercase tracking-[0.1em] text-ink hover:bg-ink hover:text-paper"
      >
        {status.canSend
          ? "Manage WhatsApp — credits, reminders, messages →"
          : stranded
            ? "Fix WhatsApp sending →"
            : "Set up WhatsApp →"}
      </Link>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className="text-[12.5px] font-bold">{value}</span>
    </div>
  );
}
