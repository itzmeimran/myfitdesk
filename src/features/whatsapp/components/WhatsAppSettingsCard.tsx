import Link from "next/link";
import type { WhatsAppIntegrationSummary, WhatsAppMessageRow } from "@/features/whatsapp/queries";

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
 * as of 2026-09-13. Connecting, disconnecting, testing, credits and reminder
 * settings are all on that page and deliberately *not* duplicated here —
 * two copies of the same connect flow in two nav locations is how the two
 * drift apart.
 *
 * Owner-only, matching the rest of this page (dashboard/settings/page.tsx
 * returns early for non-owners before this even renders). Never shown here:
 * access tokens — the props come from getWhatsAppIntegrationSummary(), which
 * doesn't select that column at all.
 */
export function WhatsAppSettingsCard({
  integration,
  recentMessages,
}: {
  integration: WhatsAppIntegrationSummary;
  recentMessages: WhatsAppMessageRow[];
}) {
  const connected = integration?.status === "connected";

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Communication — WhatsApp Business
      </span>

      {connected ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12.5px]">
          <Field label="Status" value="Connected" />
          <Field label="Phone number" value={integration.phoneNumberE164 ?? "—"} />
          <Field label="Business name" value={integration.businessName ?? "—"} />
          <Field
            label="Connected"
            value={
              integration.connectedAt
                ? new Date(integration.connectedAt).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })
                : "—"
            }
          />
        </div>
      ) : (
        <>
          {integration?.status === "error" && integration.lastError ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {integration.lastError}
            </p>
          ) : (
            <p className="text-[12.5px] leading-relaxed text-mute">
              Not connected yet. Connect your gym&apos;s own WhatsApp Business number to send
              membership updates, payment notifications and renewal reminders to your members.
            </p>
          )}
        </>
      )}

      {connected && recentMessages.length > 0 ? (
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
        {connected ? "Manage WhatsApp — credits, reminders, messages →" : "Set up WhatsApp →"}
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
