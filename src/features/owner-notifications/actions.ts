"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { getSessionContext } from "@/core/auth/get-session-context";
import { toE164 } from "@/core/phone/normalize";
import { zonedDayIso } from "@/core/dates/timezone";
import { buildOwnerAppLink } from "./app-links";
import { OWNER_NOTIFICATION_TEMPLATES, OWNER_NOTIFICATION_TYPES, type OwnerNotificationType } from "./config";

export async function touchOwnerActivity(organizationId: string): Promise<void> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner" || ctx.organization.id !== organizationId) return;
  const supabase = await createClient();
  const { error } = await supabase.rpc("touch_owner_activity", { p_organization_id: ctx.organization.id });
  if (error) console.error("[owner-whatsapp] failed to touch owner activity", error.message);
}

const ownerPreferenceSchema = z.discriminatedUnion("key", [
  z.object({
    key: z.enum(["dailyBrief", "inactivityAlerts", "lowCreditAlerts"]),
    value: z.boolean(),
  }),
  z.object({ key: z.literal("dailyBriefTime"), value: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
]);

export type SetOwnerAutomationPreferenceInput = z.input<typeof ownerPreferenceSchema>;
export type SetOwnerAutomationPreferenceResult = { error: string | null };

function ownerPreferenceColumns(pref: z.infer<typeof ownerPreferenceSchema>) {
  switch (pref.key) {
    case "dailyBrief":
      return { daily_brief_enabled: pref.value };
    case "inactivityAlerts":
      return { inactivity_alerts_enabled: pref.value };
    case "lowCreditAlerts":
      return { low_credit_alerts_enabled: pref.value };
    case "dailyBriefTime":
      return { daily_brief_time: `${pref.value}:00` };
  }
}

/**
 * Saves ONE gym-owner-assistant preference the moment it changes — the same
 * instant-save shape as setWhatsAppAutomationPreference, replacing the old
 * four-field form with its Save button. One column per upsert, so changing the
 * delivery time can't rewrite the three switches from a stale form snapshot.
 */
export async function setOwnerAutomationPreference(
  input: SetOwnerAutomationPreferenceInput,
): Promise<SetOwnerAutomationPreferenceResult> {
  const parsed = ownerPreferenceSchema.safeParse(input);
  if (!parsed.success) {
    return { error: input.key === "dailyBriefTime" ? "Choose a valid delivery time in IST." : "That setting isn't valid." };
  }
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can change these automations." };

  const supabase = await createClient();
  const { error } = await supabase.from("owner_whatsapp_automation_settings").upsert(
    { organization_id: ctx.organization.id, ...ownerPreferenceColumns(parsed.data) },
    { onConflict: "organization_id" },
  );
  if (error) return { error: `Couldn't save this: ${error.message}` };
  revalidatePath("/dashboard/whatsapp");
  return { error: null };
}

export type DevelopmentTriggerState = { error: string | null; queued?: boolean };

export async function triggerOwnerNotificationForDevelopment(
  _previous: DevelopmentTriggerState,
  formData: FormData,
): Promise<DevelopmentTriggerState> {
  if (process.env.NODE_ENV === "production") return { error: "Development triggers are disabled in production." };
  const type = String(formData.get("notificationType") ?? "") as OwnerNotificationType;
  if (type === "saas_subscription_receipt") return { error: "Use a genuine DEV platform payment to test its receipt." };
  if (!OWNER_NOTIFICATION_TYPES.includes(type)) return { error: "Unknown owner notification type." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can trigger this test." };
  const supabase = await createClient();
  const { data: owner } = await supabase
    .from("staff_memberships")
    .select("phone_e164")
    .eq("organization_id", ctx.organization.id)
    .eq("user_id", ctx.userId)
    .eq("role", "owner")
    .maybeSingle();
  const phone = owner?.phone_e164 ? toE164(owner.phone_e164) : null;
  if (!phone) return { error: "Add a valid WhatsApp phone number to the owner profile first." };

  const config = OWNER_NOTIFICATION_TEMPLATES[type];
  const link = buildOwnerAppLink(config.destination);
  if (!link) return { error: "MYFITDESK_APP_BASE_URL is not configured." };
  const localDate = zonedDayIso(new Date(), ctx.organization.default_timezone);
  const { data: subscription } = await supabase
    .from("organization_subscriptions")
    .select("current_period_end")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  const { data: activity } = await supabase
    .from("owner_activity_state")
    .select("inactivity_cycle_started_at")
    .eq("organization_id", ctx.organization.id)
    .eq("owner_user_id", ctx.userId)
    .maybeSingle();
  const { data: balance } = await supabase
    .from("whatsapp_credit_balances")
    .select("balance, purchased_total, used_total")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  const payload: Record<string, unknown> = { simulation: true };
  if (type === "daily_breif") Object.assign(payload, { localDate, timeZone: ctx.organization.default_timezone });
  if (type === "subscription_expiry_reminder") {
    if (!subscription) return { error: "No MyFitDesk subscription exists to simulate." };
    Object.assign(payload, {
      expectedPeriodEnd: subscription.current_period_end,
      expiryDate: zonedDayIso(subscription.current_period_end, ctx.organization.default_timezone),
      status: "3 days remaining",
      stage: "3_days",
      planName: "MyFitDesk",
      timeZone: ctx.organization.default_timezone,
    });
  }
  if (type === "owner_inactivity_reminder") {
    Object.assign(payload, {
      cycleStartedAt: activity?.inactivity_cycle_started_at ?? new Date().toISOString(),
      milestone: 7,
      timeZone: ctx.organization.default_timezone,
    });
  }
  if (type === "whatsapp_credits_low") {
    Object.assign(payload, {
      threshold: 20,
      creditCycle: balance ? Math.max(balance.purchased_total, balance.balance + balance.used_total) : 0,
      observedBalance: balance?.balance ?? 0,
    });
  }

  const { error } = await supabase.from("whatsapp_messages").insert({
    organization_id: ctx.organization.id,
    recipient_user_id: ctx.userId,
    recipient_role: "owner",
    phone_number_e164: phone,
    template_name: config.templateName,
    message_type: "template",
    direction: "outbound",
    status: "queued",
    category: "utility",
    origin: "owner_notification",
    notification_type: type,
    scheduled_for: new Date().toISOString(),
    idempotency_key: `dev:${type}:${ctx.organization.id}:${crypto.randomUUID()}`,
    payload,
    deep_link: link,
    web_fallback_url: link,
    max_attempts: 1,
  });
  if (error) return { error: `Couldn't queue the development notification: ${error.message}` };
  revalidatePath("/dashboard/whatsapp");
  return { error: null, queued: true };
}
