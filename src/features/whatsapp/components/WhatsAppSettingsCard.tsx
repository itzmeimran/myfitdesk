import Link from "next/link";
import { WhatsAppConnectButton } from "@/features/whatsapp/components/WhatsAppConnectButton";
import { WhatsAppConnectedActions } from "@/features/whatsapp/components/WhatsAppConnectedActions";
import type { WhatsAppIntegrationSummary, WhatsAppMessageRow } from "@/features/whatsapp/queries";

const STATUS_LABEL: Record<WhatsAppMessageRow["status"], string> = {
  queued: "Queued",
  processing: "Sending…",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
};

/**
 * Settings → Communication → WhatsApp. Owner-only, matching the rest of
 * this page (dashboard/settings/page.tsx returns early for non-owners
 * before this even renders). Never shown here: access tokens — the props
 * come from getWhatsAppIntegrationSummary(), which doesn't select that
 * column at all.
 */
export function WhatsAppSettingsCard({
  integration,
  recentMessages,
  appId,
  configId,
}: {
  integration: WhatsAppIntegrationSummary;
  recentMessages: WhatsAppMessageRow[];
  appId: string | null;
  configId: string | null;
}) {
  const connected = integration?.status === "connected";
  const metaConfigured = Boolean(appId && configId);

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Communication — WhatsApp Business
      </span>

      {!connected ? (
        <>
          <p className="text-[12.5px] leading-relaxed text-mute">
            Connect your gym&apos;s WhatsApp Business account to send membership updates, payment
            notifications, renewal reminders and other messages to your members.
          </p>

          {integration?.status === "error" && integration.lastError ? (
            <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
              {integration.lastError}
            </p>
          ) : null}

          {metaConfigured && appId && configId ? (
            <WhatsAppConnectButton appId={appId} configId={configId} />
          ) : (
            <p className="text-[11.5px] font-semibold text-mute">
              WhatsApp isn&apos;t configured for this environment yet — see CLAUDE.md for the Meta
              setup steps.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12.5px]">
            <Field label="Business name" value={integration.businessName ?? "—"} />
            <Field label="Phone number" value={integration.phoneNumberE164 ?? "—"} />
            <Field label="WABA ID" value={integration.wabaId ?? "—"} mono />
            <Field label="Phone number ID" value={integration.phoneNumberId ?? "—"} mono />
            <Field label="Status" value="Connected" />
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

          <WhatsAppConnectedActions />

          {recentMessages.length > 0 ? (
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
        </>
      )}

      <Link
        href="/dashboard/settings/whatsapp"
        className="press-scale border-[1.5px] border-ink py-2.5 text-center text-[12px] font-bold uppercase tracking-[0.1em] text-ink hover:bg-ink hover:text-paper"
      >
        {connected ? "Manage WhatsApp — credits, reminders, messages →" : "WhatsApp credits & settings →"}
      </Link>
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className={`text-[12.5px] font-bold ${mono ? "font-mono text-[11px]" : ""}`}>{value}</span>
    </div>
  );
}
