import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { toE164 } from "@/core/phone/normalize";
import {
  resolveAutoNotificationState,
  type AutoNotificationBlockedReason,
} from "@/features/whatsapp/auto-notification-state";
import { WHATSAPP_TEMPLATES } from "@/features/whatsapp/templates";

export async function getMemberWelcomeSettings(supabase: SupabaseClient<Database>, organizationId: string) {
  const { data, error } = await supabase.from("whatsapp_integrations")
    .select("auto_notifications_enabled, welcome_enabled")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export type AutoWelcomeOutcome =
  | { outcome: "queued" | "duplicate" }
  | { outcome: "skipped"; reason: AutoNotificationBlockedReason | "not_first_membership" | "member_ineligible" | "missing_values" }
  | { outcome: "failed"; error: string };

/** Queues the welcome only for the member's first saved membership. This is
 * called after the membership transaction commits; imports/backfills never
 * call it, and migration 0158 is the final one-per-member race guard. */
export async function enqueueFirstMembershipWelcome(
  supabase: SupabaseClient<Database>,
  params: { organizationId: string; gymName: string; memberId: string; subscriptionId: string },
): Promise<AutoWelcomeOutcome> {
  try {
    const state = await resolveAutoNotificationState(supabase, params.organizationId);
    if (!state.enabled) return { outcome: "skipped", reason: state.reason };

    const settings = await getMemberWelcomeSettings(supabase, params.organizationId);
    if (!settings?.welcome_enabled) return { outcome: "skipped", reason: "disabled" };

    const { data: firstMembership, error: membershipError } = await supabase
      .from("member_subscriptions")
      .select("id, plan_name_snapshot, end_date")
      .eq("organization_id", params.organizationId)
      .eq("member_id", params.memberId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (membershipError) return { outcome: "failed", error: membershipError.message };
    if (!firstMembership || firstMembership.id !== params.subscriptionId) {
      return { outcome: "skipped", reason: "not_first_membership" };
    }

    const { data: member, error: memberError } = await supabase
      .from("members")
      .select("first_name, last_name, member_code, phone_e164, joined_on, status, deleted_at, whatsapp_opt_out")
      .eq("organization_id", params.organizationId)
      .eq("id", params.memberId)
      .maybeSingle();
    if (memberError) return { outcome: "failed", error: memberError.message };
    if (!member || member.deleted_at || member.status !== "active" || member.whatsapp_opt_out) {
      return { outcome: "skipped", reason: "member_ineligible" };
    }

    const phone = member.phone_e164 ? toE164(member.phone_e164) : null;
    const memberName = [member.first_name, member.last_name].filter(Boolean).join(" ").trim();
    const gymName = params.gymName.trim();
    const planName = firstMembership.plan_name_snapshot.trim();
    if (!phone || !memberName || !gymName || !member.member_code || !member.joined_on || !planName || !firstMembership.end_date) {
      return { outcome: "skipped", reason: "missing_values" };
    }

    const template = WHATSAPP_TEMPLATES.welcome_member;
    const { error } = await supabase.from("whatsapp_messages").insert({
      organization_id: params.organizationId,
      member_id: params.memberId,
      subscription_id: params.subscriptionId,
      phone_number_e164: phone,
      template_name: template.name,
      template_key: "welcome_member",
      message_type: "template",
      status: "queued",
      category: "utility",
      origin: "auto_welcome",
      payload: {
        variables: [],
        namedVariables: {
          member_name: memberName,
          gym_name: gymName,
          member_id: member.member_code,
          plan_name: planName,
          date_of_joining: formatIsoDateForDisplay(member.joined_on),
          expiry_date: formatIsoDateForDisplay(firstMembership.end_date),
        },
      },
      max_attempts: 5,
    });
    if (error?.code === "23505") return { outcome: "duplicate" };
    if (error) return { outcome: "failed", error: error.message };
    return { outcome: "queued" };
  } catch (error) {
    return { outcome: "failed", error: error instanceof Error ? error.message : "Couldn't queue member welcome." };
  }
}
