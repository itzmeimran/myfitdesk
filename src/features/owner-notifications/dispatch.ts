import "server-only";
import { withMessageContent } from "@/features/whatsapp/message-content";
import { saveDispatchContent } from "@/features/whatsapp/server/message-content";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { toE164 } from "@/core/phone/normalize";
import { zonedDayIso } from "@/core/dates/timezone";
import {
  getTemplateBodyParameterCount,
  getTemplateBodyParameterNames,
  getWhatsAppTemplateMetadataAnyStatus,
  MetaGraphError,
  sendNamedTemplateMessage,
  sendTemplateMessage,
  uploadWhatsAppMedia,
  type WhatsAppTemplateMetadata,
} from "@/features/whatsapp/server/graph-client";
import {
  ensureManagedWebhookSubscription,
  resolveManagedWhatsAppSender,
} from "@/features/whatsapp/server/sender-resolution";
import type { WhatsAppMessageCategory } from "@/features/whatsapp/credits";
import { buildDailyBrief } from "./daily-brief";
import { buildPurchaseInvoiceDocument } from "./purchase-invoice-document";
import { isDailyBriefPaused, DEFAULT_CREDIT_THRESHOLDS, isOwnerNotificationType, OWNER_NOTIFICATION_TEMPLATES, type OwnerNotificationType } from "./config";
import { calendarDayDifference, currentCreditThreshold, localDateParts, ownerDisplayName, ownerTemplateParameter, whatsappCreditCycle } from "./rules";

type Client = SupabaseClient<Database>;

export type OwnerNotificationQueueRow = {
  id: string;
  organization_id: string;
  recipient_user_id?: string | null;
  phone_number_e164: string;
  notification_type?: string | null;
  template_name: string | null;
  payload: Record<string, unknown> | null;
  deep_link?: string | null;
  web_fallback_url?: string | null;
};

export type OwnerNotificationSkipCode =
  | "NO_OWNER_PHONE"
  | "INVALID_OWNER_PHONE"
  | "NO_WHATSAPP_CREDITS"
  | "TEMPLATE_NOT_APPROVED"
  | "TEMPLATE_REJECTED"
  | "TEMPLATE_DISABLED"
  | "TEMPLATE_PAUSED"
  | "TEMPLATE_NOT_FOUND"
  | "TEMPLATE_PARAMETER_MISMATCH"
  | "INSUFFICIENT_CONFIGURATION"
  | "SUBSCRIPTION_RENEWED"
  | "OWNER_ACTIVE"
  | "CREDITS_RECHARGED"
  | "CREDIT_ALERT_SUPERSEDED"
  | "ACCOUNT_INELIGIBLE";

export class OwnerNotificationSkipError extends Error {
  constructor(
    public readonly reason: OwnerNotificationSkipCode,
    message: string,
  ) {
    super(message);
    this.name = "OwnerNotificationSkipError";
  }
}

function stringValue(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberValue(payload: Record<string, unknown>, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** True when the approved template declares a DOCUMENT (PDF) header, which
 * Meta then requires on every send. */
function templateHasDocumentHeader(template: WhatsAppTemplateMetadata): boolean {
  return template.components.some(
    (component) =>
      String(component.type ?? "").toUpperCase() === "HEADER" &&
      String(component.format ?? "").toUpperCase() === "DOCUMENT",
  );
}

function categoryFromMeta(template: WhatsAppTemplateMetadata): WhatsAppMessageCategory {
  const category = String(template.category ?? "").toLowerCase();
  if (category === "utility" || category === "marketing" || category === "authentication") return category;
  throw new OwnerNotificationSkipError(
    "INSUFFICIENT_CONFIGURATION",
    `Meta returned an unsupported category for ${template.name}.`,
  );
}

function templateStatusReason(status: string): OwnerNotificationSkipCode {
  switch (status.toUpperCase()) {
    case "REJECTED":
      return "TEMPLATE_REJECTED";
    case "DISABLED":
      return "TEMPLATE_DISABLED";
    case "PAUSED":
      return "TEMPLATE_PAUSED";
    default:
      return "TEMPLATE_NOT_APPROVED";
  }
}

function urlButtonParameter(template: WhatsAppTemplateMetadata, link: string | null | undefined): string | undefined {
  if (!link) return undefined;
  const buttonsComponent = template.components.find(
    (component) => String(component.type ?? "").toUpperCase() === "BUTTONS",
  );
  const urlButton = buttonsComponent?.buttons?.find(
    (button) => String(button.type ?? "").toUpperCase() === "URL" && typeof button.url === "string",
  );
  const configuredUrl = typeof urlButton?.url === "string" ? urlButton.url : null;
  if (!configuredUrl || !configuredUrl.includes("{{1}}")) return undefined;
  const prefix = configuredUrl.split("{{1}}")[0];
  if (!link.startsWith(prefix)) {
    throw new OwnerNotificationSkipError(
      "INSUFFICIENT_CONFIGURATION",
      `The dynamic URL button prefix on ${template.name} does not match MYFITDESK_APP_BASE_URL.`,
    );
  }
  return link.slice(prefix.length);
}

const POSITIONAL_ORDER: Record<OwnerNotificationType, readonly string[]> = {
  saas_subscription_receipt: ["owner_name", "gym_name", "purchase_item", "amount_paid", "order_id"],
  daily_breif: ["owner_name", "gym_name", "summary_date", "yesterday_summary", "today_summary"],
  subscription_expiry_reminder: ["owner_name", "gym_name", "plan_name", "expiry_date", "status"],
  owner_inactivity_reminder: ["owner_name", "gym_name", "inactive_days"],
  whatsapp_credits_low: ["owner_name", "gym_name", "credits_balance", "threshold_status"],
};

function bindTemplateValues(
  type: OwnerNotificationType,
  template: WhatsAppTemplateMetadata,
  values: Record<string, string>,
): { named: Record<string, string> | null; positional: string[] | null } {
  if (type === "saas_subscription_receipt") {
    if (template.parameterFormat !== "named") {
      throw new OwnerNotificationSkipError(
        "TEMPLATE_PARAMETER_MISMATCH",
        "The approved platform_purchase_confirmation template must use named parameters.",
      );
    }
    const required = POSITIONAL_ORDER[type];
    const names = getTemplateBodyParameterNames(template);
    const missing = required.filter((name) => !names.includes(name));
    const extra = names.filter((name) => !required.includes(name));
    if (missing.length > 0 || extra.length > 0) {
      throw new OwnerNotificationSkipError(
        "TEMPLATE_PARAMETER_MISMATCH",
        `The approved ${template.name} variables do not match the purchase-confirmation contract.`,
      );
    }
    return {
      named: Object.fromEntries(required.map((name) => [name, ownerTemplateParameter(values[name])])),
      positional: null,
    };
  }
  if (template.parameterFormat === "named") {
    const names = getTemplateBodyParameterNames(template);
    const missing = names.filter((name) => !(name in values));
    if (missing.length > 0) {
      throw new OwnerNotificationSkipError(
        "TEMPLATE_PARAMETER_MISMATCH",
        `The approved ${template.name} template uses unsupported named parameters: ${missing.join(", ")}.`,
      );
    }
    return { named: Object.fromEntries(names.map((name) => [name, ownerTemplateParameter(values[name])])), positional: null };
  }

  const expected = getTemplateBodyParameterCount(template);
  const order = POSITIONAL_ORDER[type];
  if (expected > order.length) {
    throw new OwnerNotificationSkipError(
      "TEMPLATE_PARAMETER_MISMATCH",
      `The approved ${template.name} template expects ${expected} values; ${order.length} are configured.`,
    );
  }
  return { named: null, positional: order.slice(0, expected).map((name) => ownerTemplateParameter(values[name] ?? "—")) };
}

async function buildValues(
  supabase: Client,
  row: OwnerNotificationQueueRow,
  type: OwnerNotificationType,
  owner: { first_name: string | null; last_name: string | null },
  gymName: string,
): Promise<Record<string, string>> {
  const payload = row.payload ?? {};
  const simulation = payload.simulation === true && process.env.NODE_ENV !== "production";
  const common = {
    owner_name: ownerDisplayName(owner),
    gym_name: gymName,
    deep_link: row.deep_link ?? "",
    web_fallback_url: row.web_fallback_url ?? row.deep_link ?? "",
    action_url: row.deep_link ?? "",
  };

  if (type === "saas_subscription_receipt") {
    const paymentId = stringValue(payload, "platformPaymentId");
    const creditPurchaseId = stringValue(payload, "whatsappCreditPurchaseId");
    if (!paymentId && !creditPurchaseId) {
      throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "Purchase confirmation has no purchase reference.");
    }
    if (paymentId) {
      const { data: payment, error } = await supabase.from("platform_payments")
        .select("amount_minor, currency, invoice_number, status, pricing_review_required, platform_packages(name)")
        .eq("id", paymentId).eq("organization_id", row.organization_id).maybeSingle();
      if (error) throw new Error(error.message);
      if (payment?.status !== "succeeded" || !payment.invoice_number || payment.pricing_review_required) {
        throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "Subscription purchase is not a settled invoiced charge.");
      }
      if (payment.currency !== "INR") {
        throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "The rupee purchase template cannot represent this currency.");
      }
      const plan = payment.platform_packages as unknown as { name: string } | null;
      if (!plan?.name) {
        throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "Subscription purchase has no package description.");
      }
      return {
        ...common,
        purchase_item: `${plan.name} subscription`,
        amount_paid: (payment.amount_minor / 100).toFixed(2),
        order_id: payment.invoice_number,
      };
    }

    const { data: purchase, error } = await supabase.from("whatsapp_credit_purchases")
      .select("amount_minor, currency, credits, invoice_number, status, whatsapp_credit_packages(name)")
      .eq("id", creditPurchaseId!).eq("organization_id", row.organization_id).maybeSingle();
    if (error) throw new Error(error.message);
    if (purchase?.status !== "succeeded" || !purchase.invoice_number) {
      throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "WhatsApp credit purchase is not a settled invoiced charge.");
    }
    if (purchase.currency !== "INR") {
      throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "The rupee purchase template cannot represent this currency.");
    }
    const pack = purchase.whatsapp_credit_packages as unknown as { name: string } | null;
    const creditCount = new Intl.NumberFormat("en-IN").format(purchase.credits);
    return {
      ...common,
      purchase_item: pack?.name?.trim() || `${creditCount} WhatsApp credits`,
      amount_paid: (purchase.amount_minor / 100).toFixed(2),
      order_id: purchase.invoice_number,
    };
  }

  if (type === "daily_breif") {
    // Catches a job queued before the brief was paused, so it is never sent.
    if (isDailyBriefPaused()) {
      throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "The daily brief is switched off.");
    }
    const localDate = stringValue(payload, "localDate");
    const timeZone = stringValue(payload, "timeZone");
    if (!localDate || !timeZone) {
      throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "The daily brief job has no local date/timezone.");
    }
    if (localDate !== localDateParts(new Date(), timeZone).date) {
      throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "The daily brief's date is stale; today's actions must not be sent under an old date.");
    }
    const { data: balance, error: balanceError } = await supabase
      .from("whatsapp_credit_balances")
      .select("balance")
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    if (balanceError) throw new Error(`Couldn't check the daily brief credit balance: ${balanceError.message}`);
    if ((!balance || balance.balance <= 0) && !simulation) {
      throw new OwnerNotificationSkipError("NO_WHATSAPP_CREDITS", "Daily brief requires a positive WhatsApp balance.");
    }
    const brief = await buildDailyBrief(supabase, { organizationId: row.organization_id, localDate, timeZone });
    return {
      ...common,
      summary_date: brief.summaryDate,
      yesterday_summary: brief.yesterdaySummary,
      today_summary: brief.todaySummary,
    };
  }

  if (type === "subscription_expiry_reminder") {
    const expectedPeriodEnd = stringValue(payload, "expectedPeriodEnd");
    const { data: subscription, error } = await supabase
      .from("organization_subscriptions")
      .select(
        "status, current_period_end, package_id, platform_packages!organization_subscriptions_package_id_fkey(name)",
      )
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    if (error || !subscription) {
      throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "The MyFitDesk subscription is unavailable.");
    }
    if (!expectedPeriodEnd || subscription.current_period_end !== expectedPeriodEnd) {
      throw new OwnerNotificationSkipError("SUBSCRIPTION_RENEWED", "The subscription period changed after this reminder was queued.");
    }
    const packageRow = subscription.platform_packages as unknown as { name: string } | null;
    const status = stringValue(payload, "status") ?? "Subscription expiring";
    const expiryDate = stringValue(payload, "expiryDate") ?? zonedDayIso(subscription.current_period_end, stringValue(payload, "timeZone") ?? "Asia/Kolkata");
    return {
      ...common,
      plan_name: packageRow?.name ?? stringValue(payload, "planName") ?? "MyFitDesk",
      expiry_date: expiryDate,
      countdown: status,
      status,
      countdown_status: status,
    };
  }

  if (type === "owner_inactivity_reminder") {
    const expectedCycle = stringValue(payload, "cycleStartedAt");
    const milestone = numberValue(payload, "milestone");
    const timeZone = stringValue(payload, "timeZone") ?? "Asia/Kolkata";
    const [{ data: activity }, { data: subscription }] = await Promise.all([
      supabase
        .from("owner_activity_state")
        .select("last_active_at, inactivity_cycle_started_at")
        .eq("organization_id", row.organization_id)
        .eq("owner_user_id", row.recipient_user_id ?? "")
        .maybeSingle(),
      supabase
        .from("organization_subscriptions")
        .select("current_period_end")
        .eq("organization_id", row.organization_id)
        .maybeSingle(),
    ]);
    if (!subscription || zonedDayIso(subscription.current_period_end, timeZone) < localDateParts(new Date(), timeZone).date) {
      throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "Expired accounts do not receive inactivity reminders.");
    }
    if ((!activity || !expectedCycle || activity.inactivity_cycle_started_at !== expectedCycle) && !simulation) {
      throw new OwnerNotificationSkipError("OWNER_ACTIVE", "The owner became active after this reminder was queued.");
    }
    const inactiveDays = activity
      ? calendarDayDifference(zonedDayIso(activity.last_active_at, timeZone), localDateParts(new Date(), timeZone).date)
      : milestone ?? 0;
    if (!milestone || (inactiveDays < milestone && !simulation)) {
      throw new OwnerNotificationSkipError("OWNER_ACTIVE", "The owner is no longer inactive for this milestone.");
    }
    return {
      ...common,
      inactive_days: String(inactiveDays),
      inactivity_days: String(inactiveDays),
      milestone: `${milestone} days`,
    };
  }

  const threshold = numberValue(payload, "threshold");
  const expectedCycle = numberValue(payload, "creditCycle");
  const { data: balance } = await supabase
    .from("whatsapp_credit_balances")
    .select("balance, purchased_total, used_total")
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (!balance || threshold === null || expectedCycle === null) {
    throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "The WhatsApp credit wallet is unavailable.");
  }
  if ((whatsappCreditCycle(balance) !== expectedCycle || balance.balance > threshold) && !simulation) {
    throw new OwnerNotificationSkipError("CREDITS_RECHARGED", "The WhatsApp credit balance was recharged after this alert was queued.");
  }
  if (!simulation && currentCreditThreshold(balance.balance, DEFAULT_CREDIT_THRESHOLDS) !== threshold) {
    throw new OwnerNotificationSkipError("CREDIT_ALERT_SUPERSEDED", "A newer credit warning has replaced this one.");
  }
  const thresholdStatus = threshold === 0
    ? "WhatsApp automation is off because your credits are exhausted. Recharge, then turn automation back on."
    : `You have ${balance.balance} credits left. Recharge to keep member reminders and receipts going.`;
  return {
    ...common,
    credits_balance: String(balance.balance),
    credit_balance: String(balance.balance),
    balance: String(balance.balance),
    threshold: String(threshold),
    threshold_status: thresholdStatus,
    status: thresholdStatus,
  };
}

export async function dispatchOwnerNotificationToMeta(
  supabase: Client,
  row: OwnerNotificationQueueRow,
): Promise<{ metaMessageId: string; category: WhatsAppMessageCategory; templateName: string }> {
  if (!isOwnerNotificationType(row.notification_type)) {
    throw new OwnerNotificationSkipError("INSUFFICIENT_CONFIGURATION", "Unknown owner notification type.");
  }
  const type = row.notification_type;
  const config = OWNER_NOTIFICATION_TEMPLATES[type];
  const sender = resolveManagedWhatsAppSender();
  if (!sender || !sender.wabaId) {
    throw new OwnerNotificationSkipError(
      "INSUFFICIENT_CONFIGURATION",
      "MyFitDesk's managed WhatsApp sender or WABA ID is not configured.",
    );
  }

  const { data: owner, error: ownerError } = await supabase
    .from("staff_memberships")
    .select("first_name, last_name, phone_e164, access_status, deletion_requested_at")
    .eq("organization_id", row.organization_id)
    .eq("user_id", row.recipient_user_id ?? "")
    .eq("role", "owner")
    .maybeSingle();
  if (ownerError || !owner || owner.access_status !== "active" || owner.deletion_requested_at) {
    throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "The primary owner is no longer eligible for notifications.");
  }
  if (!owner.phone_e164) throw new OwnerNotificationSkipError("NO_OWNER_PHONE", "The primary owner has no phone number.");
  const phone = toE164(owner.phone_e164);
  if (!phone) throw new OwnerNotificationSkipError("INVALID_OWNER_PHONE", "The primary owner's phone number is invalid.");

  const { data: organization } = await supabase
    .from("organizations")
    .select("name, deletion_requested_at")
    .eq("id", row.organization_id)
    .maybeSingle();
  if (!organization || organization.deletion_requested_at) {
    throw new OwnerNotificationSkipError("ACCOUNT_INELIGIBLE", "The gym is deactivated.");
  }

  let template: WhatsAppTemplateMetadata;
  try {
    template = await getWhatsAppTemplateMetadataAnyStatus({
      wabaId: sender.wabaId,
      accessToken: sender.accessToken,
      templateName: config.templateName,
      preferredLanguage: config.fallbackLanguage,
    });
  } catch (error) {
    if (!(error instanceof MetaGraphError) || error.code !== 132001) throw error;
    throw new OwnerNotificationSkipError(
      "TEMPLATE_NOT_FOUND",
      error instanceof Error ? error.message : `Template ${config.templateName} was not found.`,
    );
  }
  const category = categoryFromMeta(template);
  if (type === "saas_subscription_receipt" && category !== "utility") {
    throw new OwnerNotificationSkipError(
      "TEMPLATE_PARAMETER_MISMATCH",
      "platform_purchase_confirmation must be approved as a Utility template.",
    );
  }
  const { error: metadataError } = await supabase
    .from("whatsapp_messages")
    .update({ category, template_name: template.name })
    .eq("id", row.id)
    .eq("organization_id", row.organization_id);
  if (metadataError) {
    throw new Error(`Couldn't persist live Meta template metadata: ${metadataError.message}`);
  }
  if (template.status.toUpperCase() !== "APPROVED") {
    throw new OwnerNotificationSkipError(
      templateStatusReason(template.status),
      `Template ${template.name} is ${template.status.toUpperCase()}.`,
    );
  }

  // A stale webhook subscription must be visible to operators, but it must
  // not suppress an otherwise valid owner alert. Meta can still accept the
  // message and its ID remains in history while the subscription repair is
  // retried by later sends.
  try {
    await ensureManagedWebhookSubscription(sender, supabase);
  } catch (error) {
    console.warn("[owner-whatsapp] managed webhook subscription check failed", {
      organizationId: row.organization_id,
      messageId: row.id,
      error: error instanceof Error ? error.message : "Unknown webhook subscription error",
    });
  }
  const values = await buildValues(supabase, row, type, owner, organization.name);
  const bound = bindTemplateValues(type, template, values);
  const buttonParameter = urlButtonParameter(template, row.deep_link);

  // A purchase confirmation whose approved template has a DOCUMENT header
  // carries the invoice PDF in that header — the same document the Download
  // button gives. The header is read from the live template, so the older
  // text-only version keeps sending as before. Meta rejects a send that omits
  // a header the template declares, so a PDF that can't be built is skipped
  // here rather than sent without it; an upload failure throws and is retried.
  let headerDocument: { id: string; filename: string } | undefined;
  if (type === "saas_subscription_receipt" && templateHasDocumentHeader(template)) {
    const payload = row.payload ?? {};
    const document = await buildPurchaseInvoiceDocument(supabase, {
      organizationId: row.organization_id,
      platformPaymentId: stringValue(payload, "platformPaymentId"),
      creditPurchaseId: stringValue(payload, "whatsappCreditPurchaseId"),
    });
    if (!document) {
      throw new OwnerNotificationSkipError(
        "INSUFFICIENT_CONFIGURATION",
        "The invoice PDF for this purchase couldn't be built, so the confirmation was not sent.",
      );
    }
    const { mediaId } = await uploadWhatsAppMedia(
      sender.phoneNumberId,
      sender.accessToken,
      document.pdf,
      "application/pdf",
      document.filename,
    );
    headerDocument = { id: mediaId, filename: document.filename };
  }

  await saveDispatchContent(supabase, row, withMessageContent(
    row.payload ?? null, template, bound.named ?? bound.positional ?? [],
    { document: headerDocument, buttonParameter },
  ));
  const result =
    template.parameterFormat === "named" && bound.named
      ? await sendNamedTemplateMessage({
          phoneNumberId: sender.phoneNumberId,
          accessToken: sender.accessToken,
          to: phone,
          templateName: template.name,
          languageCode: template.language,
          namedParameters: bound.named,
          headerDocument,
          urlButtonParameter: buttonParameter,
          bizOpaqueCallbackData: row.id,
        })
      : await sendTemplateMessage({
          phoneNumberId: sender.phoneNumberId,
          accessToken: sender.accessToken,
          to: phone,
          templateName: template.name,
          languageCode: template.language,
          bodyParameters: bound.positional ?? [],
          urlButtonParameter: buttonParameter,
          bizOpaqueCallbackData: row.id,
        });

  return { metaMessageId: result.metaMessageId, category, templateName: template.name };
}
