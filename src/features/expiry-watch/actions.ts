"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { sendWhatsAppMessage } from "@/features/whatsapp/messaging-service";
import { resolveWhatsAppSender } from "@/features/whatsapp/server/sender-resolution";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";

export type SetExpiredReminderResult = { error: string | null };

/**
 * The Expiry Watch page's own switch — independent of, and simpler than,
 * `updateWhatsAppReminderSettings` (features/whatsapp/actions.ts), which
 * covers the master switch plus the before-expiry ladder. This is a single
 * boolean write, called imperatively from the toggle the instant it's
 * flipped (mirrors `setHideFinancialAmounts`'s fire-and-forget shape) rather
 * than bound to a form with its own submit button — there is nothing else
 * on this control to batch a save with.
 */
export async function setExpiredReminderEnabled(enabled: boolean): Promise<SetExpiredReminderResult> {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") {
    return { error: "Only the gym owner can change this." };
  }

  const supabase = await createClient();

  // A gym using MyFitDesk's managed sender (no own WABA connected) can still
  // turn this on — same resolver every other WhatsApp entry point uses, so
  // this can't disagree with what the actual send path will do.
  const sender = await resolveWhatsAppSender(supabase, ctx.organization.id);
  if (sender.mode === "none") {
    return { error: "Connect WhatsApp, or ask MyFitDesk to enable managed sending, before turning this on." };
  }

  const { data: integration, error: loadError } = await supabase
    .from("whatsapp_integrations")
    .select("auto_notifications_enabled")
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();

  if (loadError) {
    if (isMissingTableError(loadError) || isMissingColumnError(loadError)) {
      return { error: "WhatsApp isn't set up on this deployment yet." };
    }
    return { error: `Couldn't load the WhatsApp connection: ${loadError.message}` };
  }
  if (enabled && !integration?.auto_notifications_enabled) {
    return { error: 'Turn on "Send WhatsApp automatically" in WhatsApp settings first.' };
  }

  const { error } = await supabase
    .from("whatsapp_integrations")
    .update({ expired_reminder_enabled: enabled })
    .eq("organization_id", ctx.organization.id);

  if (error) {
    if (isMissingColumnError(error)) return { error: "This isn't available on this deployment yet." };
    return { error: `Couldn't save this: ${error.message}` };
  }

  revalidatePath("/dashboard/expiry-watch");
  return { error: null };
}

export type SendExpiryWatchReminderResult = { error: string | null; ok?: boolean };

/**
 * A real WhatsApp API send from this page's own row, not the wa.me deep
 * link beside it — the deep link opens WhatsApp Web/app for a person to
 * type and send by hand, which leaves no trace this app can check later.
 * This is what makes "Sent" a real, persisted fact (see
 * listExpiryWatchMembers's whatsAppSent, keyed on subscription_id so it
 * resets automatically the moment the member renews onto a new term).
 * Owner or staff — same role gate as the page itself.
 */
export async function sendExpiryWatchReminder(
  memberId: string,
  subscriptionId: string,
  kind: "expired" | "expiring",
): Promise<SendExpiryWatchReminderResult> {
  const ctx = await getSessionContext();
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can send this." };
  }

  const supabase = await createClient();
  const { data: member } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164")
    .eq("organization_id", ctx.organization.id)
    .eq("id", memberId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!member) return { error: "Couldn't find this member." };
  if (!member.phone_e164) return { error: "This member has no phone number on file." };

  const { data: subscription } = await supabase
    .from("member_subscriptions")
    .select("end_date, plan_name_snapshot")
    .eq("organization_id", ctx.organization.id)
    .eq("id", subscriptionId)
    .maybeSingle();
  if (!subscription) return { error: "Couldn't find this membership." };

  const name = `${member.first_name} ${member.last_name ?? ""}`.trim() || "there";
  const dateLabel = formatIsoDateForDisplay(subscription.end_date);

  const result = await sendWhatsAppMessage({
    organizationId: ctx.organization.id,
    memberId,
    recipientPhoneE164: member.phone_e164,
    template: kind === "expired" ? "membership_expired" : "membership_expiry",
    variables: [name, ctx.organization.name, dateLabel],
    // Both "expiring" and "expired" now have a known, approved mapping on
    // MyFitDesk's managed WABA (membership_expiry_reminder /
    // membership_expired — see meta-managed-templates.ts). Ignored entirely
    // for OWN_WABA sending. Note the two templates name their date variable
    // differently ("date" vs "expired_on") — this stale comment used to say
    // the "expired" mapping didn't exist yet, which is why this branch was
    // still sending `undefined` for it and every managed-sender manual send
    // here failed with "This message is missing the values it needs to
    // send."
    namedVariables:
      kind === "expiring"
        ? { name, plan_name: subscription.plan_name_snapshot, gym_name: ctx.organization.name, date: dateLabel, contact_gym_name: ctx.organization.name }
        : { name, plan_name: subscription.plan_name_snapshot, gym_name: ctx.organization.name, expired_on: dateLabel, contact_gym_name: ctx.organization.name },
    category: "utility",
    origin: "single",
    subscriptionId,
    reminderDueDate: subscription.end_date,
  });

  if (!result.ok) return { error: result.error };

  revalidatePath("/dashboard/expiry-watch");
  return { error: null, ok: true };
}
