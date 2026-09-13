import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { publicEnv } from "@/core/config/public";
import {
  getWhatsAppIntegrationSummary,
  listWhatsAppMessages,
  type WhatsAppMessageStatusFilter,
} from "@/features/whatsapp/queries";
import { getWhatsAppCreditSummary, listWhatsAppCreditPackages, listWhatsAppCreditTransactions } from "@/features/whatsapp/credits";
import { WhatsAppConnectButton } from "@/features/whatsapp/components/WhatsAppConnectButton";
import { WhatsAppConnectedActions } from "@/features/whatsapp/components/WhatsAppConnectedActions";
import { WhatsAppReminderSettingsForm } from "@/features/whatsapp/components/WhatsAppReminderSettingsForm";
import { WhatsAppCreditsPanel } from "@/features/whatsapp/components/WhatsAppCreditsPanel";
import { WhatsAppCreditCheckout } from "@/features/whatsapp/components/WhatsAppCreditCheckout";
import { WhatsAppCreditTransactionsList } from "@/features/whatsapp/components/WhatsAppCreditTransactionsList";
import { WhatsAppMessagesTable } from "@/features/whatsapp/components/WhatsAppMessagesTable";
import { BackIcon } from "@/core/ui/icons";

const VALID_FILTERS: WhatsAppMessageStatusFilter[] = ["all", "sent", "delivered", "read", "failed", "queued"];

/**
 * "Settings → WhatsApp" — the full admin dashboard the spec asks for
 * (connection, credits, expiry-reminder settings, filterable message
 * history), split out from the compact WhatsAppSettingsCard shown inline on
 * /dashboard/settings so that card can stay a short summary. Owner-only,
 * same reasoning and the same fallback shape as /dashboard/audit-log:
 * connecting/disconnecting, credits and reminder settings are all
 * owner-gated at the RLS/action layer already — this is presentation, not
 * the real enforcement.
 */
export default async function WhatsAppSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const ctx = await getSessionContext();

  if (ctx.role !== "owner") {
    return (
      <div className="px-4 py-10 text-center text-sm text-mute md:px-8">
        Only an owner can manage WhatsApp.
      </div>
    );
  }

  const params = await searchParams;
  const filter: WhatsAppMessageStatusFilter = VALID_FILTERS.includes(params.status as WhatsAppMessageStatusFilter)
    ? (params.status as WhatsAppMessageStatusFilter)
    : "all";

  const supabase = await createClient();
  // Five independent queries — a transient blip on any one of them used to
  // throw the whole `Promise.all` and take down this page (this is the same
  // "Buy WhatsApp Credits" crash reported: a cold-start connection hiccup on
  // any of these five, not something specific to credits). Retried together
  // rather than each wrapped separately, since the underlying cause (a cold
  // connection, a moment of clock skew) is a property of the *request*, not
  // of one query — if one failed transiently, the others were likely on the
  // same rough timing anyway, and retrying the whole batch is one clear,
  // bounded retry instead of five independent ones.
  const [integration, credits, creditPackages, creditTransactions, messages] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getWhatsAppIntegrationSummary(client, ctx.organization.id),
        getWhatsAppCreditSummary(client, ctx.organization.id),
        listWhatsAppCreditPackages(client),
        listWhatsAppCreditTransactions(client, ctx.organization.id),
        listWhatsAppMessages(client, ctx.organization.id, filter),
      ]),
    "dashboard/settings/whatsapp",
  );

  const connected = integration?.status === "connected";
  const appId = publicEnv.NEXT_PUBLIC_META_APP_ID ?? null;
  const configId = publicEnv.NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID ?? null;
  const metaConfigured = Boolean(appId && configId);

  return (
    <div className="flex flex-col gap-4 px-4 py-5 md:px-8 md:py-8">
      <Link href="/dashboard/settings" className="flex items-center gap-1.5 text-[11.5px] font-bold text-mute hover:text-ink">
        <BackIcon size={14} /> Settings
      </Link>
      <h1 className="font-display text-xl tracking-[-0.02em]">WhatsApp Business</h1>
      <p className="text-[12px] leading-relaxed text-mute">
        Connect your gym&apos;s own WhatsApp Business number through Meta&apos;s official Cloud API to
        automatically message members — membership expiry reminders today, receipts and due
        reminders as they&apos;re wired in.
      </p>

      <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Connection</span>

        {!connected ? (
          <>
            {integration?.status === "error" && integration.lastError ? (
              <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
                {integration.lastError}
              </p>
            ) : (
              <p className="text-[12.5px] leading-relaxed text-mute">
                Not connected yet — your own WhatsApp Business number is the sender, never a
                MyFitDesk-shared one.
              </p>
            )}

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
          </>
        )}
      </div>

      <WhatsAppCreditsPanel summary={credits} />

      <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Buy credits</span>
        <p className="text-[11.5px] leading-relaxed text-mute">
          Pick a package and pay securely with Razorpay — your credits are added the moment the
          payment is confirmed.
        </p>
        <WhatsAppCreditCheckout packages={creditPackages} />
      </div>

      <WhatsAppCreditTransactionsList transactions={creditTransactions} />

      {connected ? (
        <WhatsAppReminderSettingsForm enabled={integration.expiryReminderEnabled} days={integration.expiryReminderDays} />
      ) : null}

      <WhatsAppMessagesTable messages={messages} activeFilter={filter} />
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
