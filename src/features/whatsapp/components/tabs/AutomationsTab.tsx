import type { ReactNode } from "react";
import { createClient } from "@/core/db/server-client";
import { withTransientRetry } from "@/core/db/query-retry";
import { getWhatsAppIntegrationSummary, countReminderFailuresSince, getLastAutoReceiptAt } from "@/features/whatsapp/queries";
import { getWhatsAppCreditRates } from "@/features/whatsapp/credits";
import { resolveAutoNotificationState } from "@/features/whatsapp/auto-notifications";
import { automationStatusLabel, STATUS_TONE_CLASS, STATUS_DOT_CLASS, type StatusTone } from "@/features/whatsapp/status-labels";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";
import { findManagedMappingForInternalKey } from "@/features/whatsapp/meta-managed-templates";
import { nextDailyCronRunIso, WHATSAPP_REMINDERS_CRON_UTC, formatIst } from "@/features/whatsapp/cron-schedule";
import { SectionHeading } from "@/components/SectionHeading";
import {
  DailyBriefTimeField,
  OwnerAutomationSwitch,
  ReminderDaysField,
  WhatsAppAutomationSwitch,

} from "@/features/whatsapp/components/AutomationControls";
import { DevelopmentTriggers } from "@/features/owner-notifications/components/DevelopmentTriggers";
import { OWNER_NOTIFICATION_TEMPLATES, type OwnerNotificationType } from "@/features/owner-notifications/config";

// Planned flows are product-roadmap information, not an action a gym owner
// can take. The UI and rows stay implemented so this can be restored without
// rebuilding them when one of these automations becomes real.
const SHOW_PLANNED_AUTOMATIONS = false;

// Gym Owner Assistant flows (daily brief, subscription expiry, inactivity and
// low-credit alerts) are platform-operated messages to the owner, which belong
// on the admin side rather than in a gym's own automation settings. The cards,
// switches and sends are all still implemented; flip this to show them again.
const SHOW_OWNER_ASSISTANT = false;

function formatDateTime(iso: string | null): string {
  if (!iso) return "Never yet";
  return formatIst(iso);
}

/**
 * Every automated WhatsApp flow this app actually has, one card each (spec
 * section 4) — nothing invented for a flow that isn't built. Owner-assistant
 * flows live beside the member expiry and receipt automations; anything else
 * (birthday wishes, etc.) is explicitly
 * marked "Not built yet" rather than left silently absent, which would read
 * as "I forgot this" rather than "this doesn't exist".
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
  const [failedCount, lastReceiptAt, ownerSettingsResult, ownerHistoryResult] = await Promise.all([
    countReminderFailuresSince(supabase, organizationId, integration?.lastReminderScanAt ?? null),
    getLastAutoReceiptAt(supabase, organizationId),
    SHOW_OWNER_ASSISTANT
      ? supabase
          .from("owner_whatsapp_automation_settings")
          .select("daily_brief_enabled, daily_brief_time, inactivity_alerts_enabled, low_credit_alerts_enabled")
          .eq("organization_id", organizationId)
          .maybeSingle()
      : null,
    SHOW_OWNER_ASSISTANT
      ? supabase
          .from("whatsapp_messages")
          .select("notification_type, status, created_at, error_code")
          .eq("organization_id", organizationId)
          .eq("origin", "owner_notification")
          .order("created_at", { ascending: false })
          .limit(50)
      : null,
  ]);
  const ownerSettings = ownerSettingsResult?.data;
  const latestOwnerNotification = new Map<OwnerNotificationType, { status: string; createdAt: string; errorCode: string | null }>();
  for (const row of ownerHistoryResult?.data ?? []) {
    const type = row.notification_type as OwnerNotificationType | null;
    if (type && !latestOwnerNotification.has(type)) {
      latestOwnerNotification.set(type, { status: row.status, createdAt: row.created_at, errorCode: row.error_code });
    }
  }

  const automation = automationStatusLabel(autoState);
  const ladderTemplate = WHATSAPP_TEMPLATES.membership_expiry;
  const expiredTemplate = WHATSAPP_TEMPLATES.membership_expired;
  const receiptTemplate = WHATSAPP_TEMPLATES.payment_success;
  // Under MyFitDesk's managed sender (the only mode this UI currently
  // offers — see OverviewTab.tsx), a payment receipt actually sends as the
  // real approved Meta template, not the internal "payment_success" name —
  // shown here so this card can't drift into naming a template that isn't
  // what actually gets sent.
  const receiptManagedMapping = findManagedMappingForInternalKey("payment_success");
  const receiptMetaTemplateName = receiptManagedMapping?.metaTemplateName ?? receiptTemplate.name;

  const ladderActive = Boolean(integration?.expiryReminderEnabled) && automation.tone === "ok";
  const expiredActive = Boolean(integration?.expiredReminderEnabled) && automation.tone === "ok";
  const receiptActive = autoState.enabled && autoState.receiptsEnabled;
  const masterOn = Boolean(integration?.autoNotificationsEnabled);
  const receiptSwitchOn = masterOn && (integration?.receiptEnabled ?? true);
  const needsMaster = "Turn on “Send WhatsApp automatically” above first.";

  const nextScan = integration?.expiryReminderEnabled || integration?.expiredReminderEnabled
    ? nextDailyCronRunIso(WHATSAPP_REMINDERS_CRON_UTC.hour, WHATSAPP_REMINDERS_CRON_UTC.minute)
    : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Automatic WhatsApp" />
        <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
          <p className="text-[12px] leading-relaxed text-mute">
            Let MyFitDesk message members on WhatsApp for you. This is the master switch: turn it off and
            nothing below sends, while every setting you chose stays saved for when you turn it back on. Each
            member message costs credits. Changes save as soon as you make them.
          </p>
          <WhatsAppAutomationSwitch
            prefKey="autoNotifications"
            initial={masterOn}
            label="Send WhatsApp automatically"
          />
          <p className={`flex items-center gap-2 text-[11.5px] font-semibold ${STATUS_TONE_CLASS[automation.tone]}`}>
            <span aria-hidden className={`h-2 w-2 flex-shrink-0 ${STATUS_DOT_CLASS[automation.tone]}`} />
            {automation.label} — {automation.detail}
          </p>
        </div>
      </div>

      {process.env.NODE_ENV !== "production" ? <DevelopmentTriggers /> : null}

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Membership Expiry Reminder" />
        <AutomationCard
          active={ladderActive}
          enabledSwitch={Boolean(integration?.expiryReminderEnabled)}
          description="Automatically reminds members when their membership is approaching expiry — each of the last few days before it ends, through the expiry day itself. Renewing stops the reminders immediately."
          control={
            <div className="flex flex-col gap-3">
              <WhatsAppAutomationSwitch
                prefKey="expiryReminder"
                initial={Boolean(integration?.expiryReminderEnabled)}
                label="Send expiry reminders"
                hint={masterOn ? undefined : needsMaster}
                disabled={!masterOn}
              />
              <ReminderDaysField initial={integration?.expiryReminderDays ?? 3} disabled={!masterOn} />
            </div>
          }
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
          control={
            <WhatsAppAutomationSwitch
              prefKey="expiredReminder"
              initial={Boolean(integration?.expiredReminderEnabled)}
              label="Message expired members automatically"
              hint={masterOn ? undefined : needsMaster}
              disabled={!masterOn}
            />
          }
          template={expiredTemplate.name}
          category={expiredTemplate.category}
          credits={rates[expiredTemplate.category]}
          rows={[{ label: "Last scan", value: formatDateTime(integration?.lastReminderScanAt ?? null) }]}
        />
      </div>

      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Payment Receipt" />
        <AutomationCard
          active={receiptActive}
          enabledSwitch={receiptSwitchOn}
          description="Automatically sends the payment receipt after a successful member payment. While this is off, the manual Share receipt button stays on each payment."
          control={
            <WhatsAppAutomationSwitch
              prefKey="receipt"
              initial={integration?.receiptEnabled ?? true}
              label="Send payment receipts automatically"
              hint={masterOn ? undefined : needsMaster}
              disabled={!masterOn}
            />
          }
          template={receiptMetaTemplateName}
          category={receiptTemplate.category}
          credits={rates[receiptTemplate.category]}
          rows={[{ label: "Last triggered", value: formatDateTime(lastReceiptAt) }]}
        />
        <p className="text-[11px] leading-relaxed text-mute">
          The message includes the full receipt card as an image — the same one shown when you open a
          payment&apos;s receipt in the app — along with the plan, period, amount, method, date and
          receipt number as text.
        </p>
      </div>

      {SHOW_OWNER_ASSISTANT ? (
      <div className="flex flex-col gap-3.5">
        <SectionHeading label="Gym Owner Assistant" />
        <p className="text-[11.5px] leading-relaxed text-mute">
          Operational updates sent to the primary owner from MyFitDesk&apos;s managed WhatsApp number. These do not
          use member-message credits, and they don&apos;t depend on the master switch above.
        </p>
        <OwnerFlowCard
          type="daily_breif"
          active={ownerSettings?.daily_brief_enabled ?? true}
          control={
            <div className="flex flex-col gap-3">
              <OwnerAutomationSwitch
                prefKey="dailyBrief"
                initial={ownerSettings?.daily_brief_enabled ?? true}
                label="Daily gym brief"
              />
              <DailyBriefTimeField initial={ownerSettings?.daily_brief_time ?? "06:00:00"} />
            </div>
          }
          description="A timezone-aware morning summary of yesterday's activity and today's actions. Requires a positive WhatsApp balance, but deducts no customer credits."
          latest={latestOwnerNotification.get("daily_breif")}
        />
        <OwnerFlowCard
          type="subscription_expiry_reminder"
          active
          description="System-critical MyFitDesk subscription reminders at 3, 2, 1 and 0 days. Renewal is re-checked immediately before send."
          latest={latestOwnerNotification.get("subscription_expiry_reminder")}
        />
        <OwnerFlowCard
          type="owner_inactivity_reminder"
          active={ownerSettings?.inactivity_alerts_enabled ?? true}
          control={
            <OwnerAutomationSwitch
              prefKey="inactivityAlerts"
              initial={ownerSettings?.inactivity_alerts_enabled ?? true}
              label="Owner inactivity alerts"
            />
          }
          description="One reminder at 3, 7 and 14 inactive days, resetting after the owner returns to the dashboard."
          latest={latestOwnerNotification.get("owner_inactivity_reminder")}
        />
        <OwnerFlowCard
          type="whatsapp_credits_low"
          active={ownerSettings?.low_credit_alerts_enabled ?? true}
          control={
            <OwnerAutomationSwitch
              prefKey="lowCreditAlerts"
              initial={ownerSettings?.low_credit_alerts_enabled ?? true}
              label="Low WhatsApp credit alerts"
            />
          }
          description="One alert per 100, 50, 20 and 0-credit band. Purchasing credits starts a new threshold cycle."
          latest={latestOwnerNotification.get("whatsapp_credits_low")}
        />
      </div>
      ) : null}

      {SHOW_PLANNED_AUTOMATIONS ? (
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
      ) : null}
    </div>
  );
}

function OwnerFlowCard({
  type,
  active,
  description,
  control,
  latest,
}: {
  type: OwnerNotificationType;
  active: boolean;
  description: string;
  /** The instant-save switch (and any related field) for this flow. Absent for
   * the system-critical subscription reminder, which can't be turned off. */
  control?: ReactNode;
  latest?: { status: string; createdAt: string; errorCode: string | null };
}) {
  const template = OWNER_NOTIFICATION_TEMPLATES[type];
  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`flex items-center gap-2 text-[12px] font-bold ${active ? "text-positive" : "text-mute"}`}>
          <span aria-hidden className={`h-2 w-2 ${active ? "bg-positive" : "bg-mute3"}`} />
          {active ? "Active" : "Off"}
        </span>
        <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-mute">0 customer credits</span>
      </div>
      <p className="text-[12px] leading-relaxed text-mute">{description}</p>
      {control ? <div className="border-y-[1.5px] border-line py-3">{control}</div> : null}
      <div className="grid grid-cols-2 gap-3 text-[11.5px] sm:grid-cols-3">
        <Field label="Template" value={template.templateName} mono />
        <Field label="Category" value="Read live from Meta" />
        <Field label="Last queued" value={latest ? formatDateTime(latest.createdAt) : "Never yet"} />
        <Field label="Last state" value={latest?.status ?? "—"} />
        {latest?.errorCode ? <Field label="Skip / error" value={latest.errorCode} tone="warn" /> : null}
      </div>
    </div>
  );
}

function AutomationCard({
  active,
  enabledSwitch,
  description,
  control,
  template,
  category,
  credits,
  rows,
}: {
  active: boolean;
  enabledSwitch: boolean;
  description: string;
  /** The instant-save control(s) that turn this automation on or off. */
  control?: ReactNode;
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
      {control ? <div className="border-y-[1.5px] border-line py-3">{control}</div> : null}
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
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute">{label}</span>
      <span
        className={`break-words text-[12px] font-semibold ${mono ? "font-mono break-all" : ""} ${tone ? STATUS_TONE_CLASS[tone] : "text-ink"}`}
      >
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
