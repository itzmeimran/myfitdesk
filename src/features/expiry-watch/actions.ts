"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { sendWhatsAppMessage } from "@/features/whatsapp/messaging-service";
import { setWhatsAppAutomationPreference } from "@/features/whatsapp/actions";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import type { SupabaseClient } from "@supabase/supabase-js";
import { billingWriteError } from "@/core/auth/billing-guard";
import { todayIsoInTimeZone } from "@/core/membership/status";
import { realName } from "@/core/text/display-name";

export type SetExpiredReminderResult = { error: string | null };

/** Turns the automatic "membership expired" message on or off. */
export async function setExpiredReminderEnabled(enabled: boolean): Promise<SetExpiredReminderResult> {
  // Kept as a stable entry point (the Android app calls it by name through
  // the mobile registry); the rules live in one place now.
  return setWhatsAppAutomationPreference({ key: "expiredReminder", value: enabled });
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
  reminderId?: string,
): Promise<SendExpiryWatchReminderResult> {
  const ctx = await getSessionContext();
  const writeError = billingWriteError(ctx);
  if (writeError) return { error: writeError };
  if (ctx.role === "trainer") {
    return { error: "Only an owner or staff member can send this." };
  }

  const supabase = await createClient();
  let trackedOffset: number | null = null;
  let trackedExpiry: string | null = null;
  if (reminderId) {
    const { data: tracked } = await (supabase as unknown as SupabaseClient).from("expiry_reminder_dashboard")
      .select("offset_days,expiry_date,case_status,completed,scheduled_date,local_today,subscription_id,member_id,status")
      .eq("organization_id",ctx.organization.id).eq("id",reminderId).maybeSingle();
    if (!tracked || tracked.subscription_id!==subscriptionId || tracked.member_id!==memberId || tracked.case_status!=="active" || tracked.scheduled_date>tracked.local_today) return { error: "This reminder is no longer due. Refresh and try again." };
    if (tracked.completed || ["queued","accepted"].includes(tracked.status)) return { error: "This reminder has already been contacted or is in progress. Refresh to see its status." };
    trackedOffset = tracked.offset_days;
    trackedExpiry = tracked.expiry_date;
  }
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
    .eq("member_id", memberId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!subscription) return { error: "Couldn't find this membership." };
  if(trackedExpiry && subscription.end_date!==trackedExpiry) return {error:"This membership expiry changed. Refresh and try again."};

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
    reminderOffsetDays: trackedOffset,
  });

  if (!result.ok) return { error: result.error };

  revalidatePath("/dashboard/expiry-watch");
  return { error: null, ok: true };
}

/**
 * Records that staff tapped "Send WhatsApp reminder" for this membership today,
 * so its row reads "Reminder sent" until tomorrow. The date is the branch's
 * own calendar day, set here and never taken from the client.
 */
export async function markExpiryReminderSent(subscriptionId: string): Promise<{ error: string | null }> {
  const ctx = await getSessionContext();
  const writeError = billingWriteError(ctx);
  if (writeError) return { error: writeError };
  if (ctx.role === "trainer") return { error: "Only an owner or staff member can send this." };

  const supabase = await createClient();
  const { data: sub } = await supabase
    .from("member_subscriptions")
    .select("member_id, branch_id")
    .eq("organization_id", ctx.organization.id)
    .eq("id", subscriptionId)
    .is("deleted_at", null)
    .maybeSingle();
  if (!sub) return { error: "Couldn't find this membership." };

  const branch = ctx.branches.find((b) => b.id === sub.branch_id);
  const { error } = await (supabase as unknown as SupabaseClient)
    .from("expiry_watch_contacts")
    .upsert(
      {
        organization_id: ctx.organization.id,
        branch_id: sub.branch_id,
        member_id: sub.member_id,
        subscription_id: subscriptionId,
        contact_date: todayIsoInTimeZone(branch?.timezone ?? ctx.organization.default_timezone),
        sent_by: ctx.userId,
        sent_by_name: realName(ctx),
      },
      { onConflict: "subscription_id,contact_date", ignoreDuplicates: true },
    );
  if (error) return { error: "Couldn't save that the reminder was sent. Please try again." };

  revalidatePath("/dashboard/expiry-watch");
  return { error: null };
}
