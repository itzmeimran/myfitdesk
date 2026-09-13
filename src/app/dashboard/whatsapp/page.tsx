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
import { PageHeader } from "@/components/PageHeader";

const VALID_FILTERS: WhatsAppMessageStatusFilter[] = ["all", "sent", "delivered", "read", "failed", "queued"];

/**
 * "Operations → WhatsApp" — the full admin dashboard the spec asks for
 * (connection, credits, expiry-reminder settings, filterable message
 * history). It lives under Operations rather than Settings (owner decision,
 * 2026-09-13) because it is a day-to-day outreach screen alongside Bulk
 * Reminders, not a one-off configuration form; /dashboard/settings/whatsapp
 * still redirects here so existing links and bookmarks keep working, and the
 * compact WhatsAppSettingsCard on /dashboard/settings stays a short summary
 * that links across. Owner-only,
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
    "dashboard/whatsapp",
  );

  const connected = integration?.status === "connected";
  const appId = publicEnv.NEXT_PUBLIC_META_APP_ID ?? null;
  const configId = publicEnv.NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID ?? null;
  const metaConfigured = Boolean(appId && configId);

  return (
    <div className="flex flex-col gap-4 px-4 py-6 md:px-8 md:py-9">
      <PageHeader
        eyebrow="Operations"
        title="WhatsApp Business"
        subtitle={`${
          connected ? "Connected" : "Not connected"
        } · ${credits.balance.toLocaleString("en-IN")} credits left · sent from your gym's own WhatsApp Business number through Meta's official Cloud API`}
      />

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

            {/* No Connect button without both NEXT_PUBLIC_META_APP_ID and
                NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID on this deployment — the
                Facebook JS SDK needs an app id to init and a v4 Embedded
                Signup configuration id to know what to request. Those are a
                Meta App Dashboard + Vercel env step, nothing a gym owner can
                do from here, so the copy says what is true for them rather
                than naming an internal variable. */}
            {metaConfigured && appId && configId ? (
              <WhatsAppConnectButton appId={appId} configId={configId} />
            ) : (
              <p className="border-[1.5px] border-line bg-sand/40 px-3 py-2.5 text-[11.5px] leading-relaxed font-semibold text-mute">
                Connecting a number isn&apos;t switched on for this deployment yet, so there&apos;s no
                Connect button to show. Everything below — credits, reminder settings and message
                history — still works, and your number can be connected here the moment it is.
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
        <WhatsAppReminderSettingsForm
          autoNotifications={integration.autoNotificationsEnabled}
          enabled={integration.expiryReminderEnabled}
          days={integration.expiryReminderDays}
        />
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
