import "server-only";
import { createClient } from "@/core/db/server-client";
import { loadOverviewData } from "./overview-data";
import { buildOverviewPresentation } from "./overview-presentation";
import {
  getWhatsAppIntegrationSummary,
  countReminderFailuresSince,
  getLastAutoReceiptAt,
  getInvoiceAutomationEnabled,
  getLastAutoInvoiceAt,
} from "./queries";
import { getWhatsAppCreditRates } from "./credits";
import { resolveAutoNotificationState } from "./auto-notifications";
import { automationStatusLabel } from "./status-labels";
import { nextDailyCronRunIso, WHATSAPP_REMINDERS_CRON_UTC } from "./cron-schedule";
import { WHATSAPP_TEMPLATES } from "./templates";
import { findManagedMappingForInternalKey } from "./meta-managed-templates";

/** Serialize only the presentation model; OverviewData contains private sender credentials. */
export async function loadMobileWhatsAppOverview(organizationId: string, timezone: string) {
  return buildOverviewPresentation(await loadOverviewData(organizationId, timezone), timezone);
}

export async function loadMobileWhatsAppAutomations(organizationId: string) {
  const client = await createClient();
  const [integration, rates, autoState] = await Promise.all([
    getWhatsAppIntegrationSummary(client, organizationId), getWhatsAppCreditRates(client),
    resolveAutoNotificationState(client, organizationId),
  ]);
  const [failures, lastReceiptAt, invoiceEnabled, lastInvoiceAt] = await Promise.all([
    countReminderFailuresSince(client, organizationId, integration?.lastReminderScanAt ?? null),
    getLastAutoReceiptAt(client, organizationId),
    getInvoiceAutomationEnabled(client, organizationId),
    getLastAutoInvoiceAt(client, organizationId),
  ]);
  const receiptTemplate = findManagedMappingForInternalKey("payment_success")?.metaTemplateName ?? WHATSAPP_TEMPLATES.payment_success.name;
  return {
    integration, rates, automation: automationStatusLabel(autoState),
    receiptActive: autoState.enabled && autoState.receiptsEnabled, failures, lastReceiptAt, receiptTemplate,
    invoiceEnabled, invoiceActive: autoState.enabled && invoiceEnabled, lastInvoiceAt,
    expiryTemplate: WHATSAPP_TEMPLATES.membership_expiry.name,
    expiredTemplate: WHATSAPP_TEMPLATES.membership_expired.name,
    nextScan: integration?.expiryReminderEnabled || integration?.expiredReminderEnabled
      ? nextDailyCronRunIso(WHATSAPP_REMINDERS_CRON_UTC.hour, WHATSAPP_REMINDERS_CRON_UTC.minute) : null,
  };
}
