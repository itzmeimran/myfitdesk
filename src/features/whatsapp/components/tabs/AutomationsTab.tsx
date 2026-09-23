import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { getWhatsAppIntegrationSummary, countReminderFailuresSince, getLastAutoReceiptAt } from "@/features/whatsapp/queries";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { resolveAutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { automationStatusLabel, STATUS_TONE_CLASS, STATUS_DOT_CLASS, type StatusTone } from "@/features/whatsapp/status-labels";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { nextDailyCronRunIso, WHATSAPP_REMINDERS_CRON_UTC } from "@/features/whatsapp/cron-schedule";
import { SectionHeading } from "@/components/SectionHeading";
import { WhatsAppReminderSettingsForm } from "@/features/whatsapp/components/WhatsAppReminderSettingsForm";
import { ExpiredReminderToggle } from "@/features/expiry-watch/components/ExpiredReminderToggle";

function formatDateTime(iso: string | null): string {
  if (!iso) return "Never yet";
  return new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Every automated WhatsApp flow this app actually has, one card each (spec
 * section 4) — nothing invented for a flow that isn't built. There are two
 * today: the before-expiry ladder and the post-expiry notice; anything else
 * (birthday wishes, etc.) is explicitly marked "Not built yet" rather than
 * left silently absent, which would read as "I forgot this" rather than
 * "this doesn't exist".
 *
 * A third, the automatic payment receipt, existed (migration 0069) and was
 * deliberately turned off by product decision — a member should never get an
 * unsolicited "payment successful" WhatsApp text, only the email receipt.
 * `sendAutoPaymentReceipt` (`auto-notifications.ts`) and its queue/credit
 * machinery are left in place rather than deleted, in case this is
 * revisited, but `receipt-delivery.ts` no longer calls it — so this tab
 * shows it as off rather than reading `resolveAutoNotificationState` for it,
 * which would otherwise show "Active" for something that never fires.
 */
export async function AutomationsTab({ organizationId }: { organizationId: string }) {
  const supabase = await createClient();
  const [integration, rates, autoState] = await withTransientRetry(
    supabase,
    (client) =>
      Promise.all([
        getWhatsAppIntegrationSummary(client, organizationId),
        getWhatsAppCreditRates(client),
        resolveAutoNotificationState(client, organizationId),
      ]),
    "dashboard/whatsapp/automations",
  );
  const [failedCount, lastReceiptAt] = await Promise.all([
    countReminderFailuresSince(supabase, organizationId, integration?.lastReminderScanAt ?? null),
    getLastAutoReceiptAt(supabase, organizationId),
  ]);

  const automation = automationStatusLabel(autoState);
  const ladderTemplate = WHATSAPP_TEMPLATES.membership_expiry;
  const expiredTemplate = WHATSAPP_TEMPLATES.membership_expired;

  const ladderActive = Boolean(integration?.expiryReminderEnabled) && automation.tone === "ok";
  const expiredActive = Boolean(integration?.expiredReminderEnabled) && automation.tone === "ok";

  const nextScan = integration?.expiryReminderEnabled || integration?.expiredReminderEnabled
    ? nextDailyCronRunIso(WHATSAPP_REMINDERS_CRON_UTC.hour, WHATSAPP_REMINDERS_CRON_UTC.minute)
    : null;

  return (
    <div className="flex flex-col gap-6">
      <WhatsAppReminderSettingsForm
        autoNotifications={integration?.autoNotificationsEnabled ?? false}
        enabled={integration?.expiryReminderEnabled ?? false}
        days={integration?.expiryReminderDays ?? 3}
      />

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Membership Expiry Reminder" />
        <AutomationCard
          active={ladderActive}
          enabledSwitch={Boolean(integration?.expiryReminderEnabled)}
          description="Automatically reminds members when their membership is approaching expiry."
          template={ladderTemplate.name}
          category={ladderTemplate.category}
          credits={rates[ladderTemplate.category]}
          rows={[
            { label: "Last scan", value: formatDateTime(integration?.lastReminderScanAt ?? null) },
            { label: "Next scan", value: nextScan ? formatDateTime(nextScan) : "Not scheduled — reminders are off" },
            { label: "Last messages queued", value: String(integration?.lastReminderQueued ?? 0) },
            { label: "Skipped", value: String(integration?.lastReminderSkipped ?? 0) },
            { label: "Failed", value: String(failedCount), tone: failedCount > 0 ? "bad" : "ok" },
          ]}
        />
      </div>

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Membership Expired Notice" />
        <AutomationCard
          active={expiredActive}
          enabledSwitch={Boolean(integration?.expiredReminderEnabled)}
          description="Automatically lets a member know once their membership has expired, independent of the before-expiry reminders above."
          template={expiredTemplate.name}
          category={expiredTemplate.category}
          credits={rates[expiredTemplate.category]}
          rows={[{ label: "Last scan", value: formatDateTime(integration?.lastReminderScanAt ?? null) }]}
        />
        <ExpiredReminderToggle
          initialEnabled={Boolean(integration?.expiredReminderEnabled)}
          disabled={!integration?.autoNotificationsEnabled}
        />
      </div>

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Payment Receipt" />
        <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
          <span className="flex items-center gap-2 text-[12px] font-bold text-mute">
            <span aria-hidden className="h-2 w-2 flex-shrink-0 bg-mute3" />
            Status: Off by design
          </span>
          <p className="text-[12px] leading-relaxed text-mute">
            MyFitDesk does not message a member on WhatsApp when their payment succeeds — a member gets their
            receipt by email only (when they have one on file). Nothing costs credits for this any more.
          </p>
          {lastReceiptAt ? (
            <p className="text-[10.5px] text-mute">Last sent automatically, before this was turned off: {formatDateTime(lastReceiptAt)}.</p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Other flows" />
        <div className="flex flex-col gap-2">
          <NotBuiltRow label="Birthday wishes" />
          <NotBuiltRow label="Attendance / check-in reminders" />
          <NotBuiltRow label="Scheduled promotional campaigns" />
        </div>
        <p className="text-[11px] text-mute">
          Not available yet — shown here so it&apos;s clear these are planned ideas, not automations that are
          silently failing.
        </p>
      </div>
    </div>
  );
}

function AutomationCard({
  active,
  enabledSwitch,
  description,
  template,
  category,
  credits,
  rows,
}: {
  active: boolean;
  enabledSwitch: boolean;
  description: string;
  template: string;
  category: string;
  credits: number;
  rows: { label: string; value: string; tone?: StatusTone }[];
}) {
  const tone: StatusTone = active ? "ok" : enabledSwitch ? "warn" : "unknown";
  const label = active ? "Active" : enabledSwitch ? "Paused" : "Off";

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`flex items-center gap-2 text-[12px] font-bold ${STATUS_TONE_CLASS[tone]}`}>
          <span aria-hidden className={`h-2 w-2 flex-shrink-0 ${STATUS_DOT_CLASS[tone]}`} />
          Status: {label}
        </span>
        <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute">
          {credits} credit{credits === 1 ? "" : "s"}/message
        </span>
      </div>
      <p className="text-[12px] leading-relaxed text-mute">{description}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11.5px] sm:grid-cols-3">
        <Field label="Template" value={template} mono />
        <Field label="Category" value={category} />
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t-[1.5px] border-line pt-3 sm:grid-cols-3">
        {rows.map((r) => (
          <Field key={r.label} label={r.label} value={r.value} tone={r.tone} />
        ))}
      </div>
    </div>
  );
}

function Field({ label, value, mono, tone }: { label: string; value: string; mono?: boolean; tone?: StatusTone }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute">{label}</span>
      <span className={`text-[12px] font-semibold ${mono ? "font-mono" : ""} ${tone ? STATUS_TONE_CLASS[tone] : "text-ink"}`}>
        {value}
      </span>
    </div>
  );
}

function NotBuiltRow({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-between border-[1.5px] border-line px-3.5 py-2.5">
      <span className="text-[12px] font-semibold text-mute">{label}</span>
      <span className="border-[1.5px] border-line px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-mute">
        Not built yet
      </span>
    </div>
  );
}
