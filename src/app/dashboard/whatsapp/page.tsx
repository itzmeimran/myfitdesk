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
import { SectionHeading } from "@/components/SectionHeading";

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
    <div className="flex flex-col gap-6 px-4 py-6 md:px-8 md:py-9">
      <PageHeader
        eyebrow="Operations"
        title="WhatsApp Business"
        subtitle={`${
          connected ? "Connected" : "Not connected"
        } · ${credits.balance.toLocaleString("en-IN")} credits left · sent from your gym's own WhatsApp Business number through Meta's official Cloud API`}
      />

      {/* Connection banner — the dark full-bleed card matching the imported
          reference; both connected and not-connected states share this one
          shell so the screen never has two visually different "identity"
          bands as connection state changes. */}
      <div className="flex flex-col gap-4 bg-ink p-4 text-paper md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-2">
            <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
              <span
                aria-hidden
                className={`h-1.5 w-1.5 flex-shrink-0 ${
                  connected ? "bg-[#3fc79a]" : integration?.status === "error" ? "bg-accent" : "bg-mute3"
                }`}
              />
              <span className={connected ? "text-[#3fc79a]" : integration?.status === "error" ? "text-accent" : "text-mute3"}>
                {connected ? "Connected" : integration?.status === "error" ? "Connection error" : "Not connected"}
              </span>
            </span>

            {connected ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/80">
                {integration.businessName ?? "Your WhatsApp Business account"}
                {integration.phoneNumberE164 ? ` · ${integration.phoneNumberE164}` : ""}
              </p>
            ) : integration?.status === "error" && integration.lastError ? (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/80">{integration.lastError}</p>
            ) : (
              <p className="max-w-md text-[12.5px] leading-relaxed text-paper/70">
                Messages send from your own WhatsApp Business number through Meta&apos;s official
                Cloud API — never a shared one.
              </p>
            )}
          </div>

          {!connected ? (
            metaConfigured && appId && configId ? (
              <WhatsAppConnectButton appId={appId} configId={configId} />
            ) : (
              <p className="max-w-xs text-[11px] leading-relaxed font-semibold text-paper/60">
                Connecting a number isn&apos;t switched on for this deployment yet. Everything
                below still works, and your number can be connected here the moment it is.
              </p>
            )
          ) : null}
        </div>

        {connected ? (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t-[1.5px] border-paper/15 pt-4 text-[12.5px] sm:grid-cols-3">
              <FieldOnInk label="WABA ID" value={integration.wabaId ?? "—"} mono />
              <FieldOnInk label="Phone number ID" value={integration.phoneNumberId ?? "—"} mono />
              <FieldOnInk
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
        ) : null}
      </div>

      <WhatsAppCreditsPanel summary={credits} />

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Buy credits" note="Paid securely with Razorpay" />
        <WhatsAppCreditCheckout packages={creditPackages} />
      </div>

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Transactions" />
        <WhatsAppCreditTransactionsList transactions={creditTransactions} />
      </div>

      {connected ? (
        <WhatsAppReminderSettingsForm
          autoNotifications={integration.autoNotificationsEnabled}
          enabled={integration.expiryReminderEnabled}
          days={integration.expiryReminderDays}
        />
      ) : null}

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Recent messages" />
        <WhatsAppMessagesTable messages={messages} activeFilter={filter} />
      </div>
    </div>
  );
}

function FieldOnInk({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-paper/50">{label}</span>
      <span className={`truncate font-bold text-paper ${mono ? "font-mono text-[11px]" : "text-[12.5px]"}`}>{value}</span>
    </div>
  );
}
