import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { getLiveWhatsAppTemplateCatalog } from "@/features/whatsapp/live-templates";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { buildBroadcastVariables } from "@/features/communications/broadcast-template";
import { isMissingFunctionError } from "@/core/db/missing-table";

/**
 * Turns a scheduled campaign the database has already atomically claimed
 * (bulk_communication_runs.status = 'queuing', see claim_due_broadcast_
 * campaigns / migration 0085) into real recipient + whatsapp_messages rows,
 * then flips it to 'running' — the durable queue worker (queue.ts) picks
 * those rows up from there exactly as it already does for every other
 * origin (reminders, receipts, "send now" broadcasts, bulk reminders).
 *
 * This module takes an explicit Supabase client rather than resolving one
 * itself, same reason queue.ts does: it lives inside features/** and cannot
 * import the service client (see eslint.config.mjs), and its only real
 * caller has no signed-in user at all (the scheduler cron route).
 *
 * Every check below is re-verified fresh at THIS moment, never trusted from
 * when the campaign was scheduled: group membership, phone/opt-out, the
 * template's live Meta approval, and the credit balance. Scheduling a
 * campaign reserves nothing — see scheduleGroupWhatsAppBroadcast's own
 * comment for why.
 */

type Client = SupabaseClient<Database>;
type CampaignRow = Database["public"]["Tables"]["bulk_communication_runs"]["Row"];

export type ExpandOutcome =
  | { outcome: "queued"; total: number; skipped: number }
  | { outcome: "failed"; error: string }
  | { outcome: "retry"; error: string; waitingForAudience?: boolean };

export async function expandClaimedBroadcastCampaign(supabase: Client, run: CampaignRow): Promise<ExpandOutcome> {
  if (run.audience_type !== "group" || !run.group_id) {
    return { outcome: "failed", error: "This campaign has no saved audience to send to." };
  }
  if (!run.meta_template_name || !run.template_language) {
    return { outcome: "failed", error: "This campaign's template details are incomplete." };
  }

  const [{ data: org }, { data: group }] = await Promise.all([
    supabase.from("organizations").select("name").eq("id", run.organization_id).maybeSingle(),
    supabase
      .from("communication_groups")
      .select("id, name, branch_id")
      .eq("id", run.group_id)
      .eq("organization_id", run.organization_id)
      .maybeSingle(),
  ]);
  if (!group) return { outcome: "failed", error: "The saved audience for this campaign no longer exists." };

  const { data: branch } = await supabase.from("branches").select("name").eq("id", group.branch_id).maybeSingle();

  const catalog = await getLiveWhatsAppTemplateCatalog(supabase, run.organization_id);
  if (!catalog.ok) return { outcome: "retry", error: catalog.error };
  const template = catalog.templates.find(
    (entry) =>
      entry.name === run.meta_template_name &&
      entry.language === run.template_language &&
      entry.status === "APPROVED" &&
      entry.sendableByMyFitDesk,
  );
  if (!template) return { outcome: "failed", error: "This template is no longer approved or broadcast-ready in Meta." };

  const { data: memberships, error: membershipsError } = await supabase
    .from("communication_group_members")
    .select("member_id")
    .eq("group_id", group.id)
    .eq("organization_id", run.organization_id);
  if (membershipsError) return { outcome: "retry", error: membershipsError.message };
  const memberIds = (memberships ?? []).map((m) => m.member_id);
  if (memberIds.length === 0) return { outcome: "failed", error: "This saved audience has no members." };

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("status", "active")
    .eq("organization_id", run.organization_id)
    .eq("branch_id", group.branch_id)
    .is("deleted_at", null)
    .in("id", memberIds);
  if (membersError) return { outcome: "retry", error: membersError.message };

  const eligible = (members ?? []).filter(
    (m): m is typeof m & { phone_e164: string } => Boolean(m.phone_e164) && !m.whatsapp_opt_out,
  );
  const skipped = memberIds.length - eligible.length;
  if (eligible.length === 0) {
    return { outcome: "failed", error: "No member in this saved audience has an eligible WhatsApp number and consent." };
  }

  const [{ balance }, rate] = await Promise.all([
    getWhatsAppCreditSummary(supabase, run.organization_id),
    getWhatsAppCreditRate(supabase, template.category),
  ]);
  const requiredCredits = eligible.length * rate;
  if (requiredCredits > balance) {
    // "Never attempted, never charged" at the CAMPAIGN level — no message
    // row is created, so nothing here can be re-attempted every minute (spec
    // requirement 9). Recorded as a clear, actionable failure rather than a
    // silent skip: exposeable in the UI, and the owner can duplicate this
    // campaign once credits are topped up.
    return {
      outcome: "failed",
      error: `Not enough WhatsApp credits at send time: this campaign needs ${requiredCredits.toLocaleString("en-IN")}, ${balance.toLocaleString("en-IN")} are available.`,
    };
  }

  // Checked BEFORE creating a single row, not after: bulk_communication_runs_
  // one_active_broadcast (0085) allows only one 'running' campaign per
  // group. If this claimed campaign would collide, the caller releases it
  // back to 'scheduled' for the next tick — doing that check here, before
  // any insert, is what keeps a retry from ever re-inserting recipients or
  // queue rows a first attempt already created.
  const { data: conflicting } = await supabase
    .from("bulk_communication_runs")
    .select("id")
    .eq("organization_id", run.organization_id)
    .eq("branch_id", run.branch_id)
    .eq("channel", run.channel)
    .eq("group_id", run.group_id)
    .eq("status", "running")
    .neq("id", run.id)
    .maybeSingle();
  if (conflicting) {
    return { outcome: "retry", error: "Another campaign to this same audience is still sending.", waitingForAudience: true };
  }

  const values = (run.template_parameters ?? {}) as Record<string, string>;
  const gymName = org?.name ?? "MyFitDesk";
  const branchName = branch?.name ?? "";

  const recipientRows = eligible.map((member) => ({
    id: crypto.randomUUID(),
    run_id: run.id,
    organization_id: run.organization_id,
    member_id: member.id,
    member_name: `${member.first_name} ${member.last_name ?? ""}`.trim(),
    phone_e164: member.phone_e164,
  }));

  const memberById = new Map(eligible.map((member) => [member.id, member]));
  const messageRows: Database["public"]["Tables"]["whatsapp_messages"]["Insert"][] = [];
  for (const recipient of recipientRows) {
    const member = memberById.get(recipient.member_id)!;
    const memberName = `${member.first_name} ${member.last_name ?? ""}`.trim() || "Member";
    const variables = buildBroadcastVariables(template, values, { memberName, gymName, branchName });
    if ("error" in variables) {
      // A per-member variable resolution failure here would mean the
      // schedule-time validation (scheduleGroupWhatsAppBroadcast) missed
      // something structural — treat the whole campaign as failed rather
      // than silently sending a partial audience with broken variables.
      return { outcome: "failed", error: variables.error };
    }
    messageRows.push({
      organization_id: run.organization_id,
      member_id: member.id,
      phone_number_e164: member.phone_e164,
      template_name: template.name,
      template_key: null,
      message_type: "template",
      status: "queued",
      category: template.category,
      origin: "bulk",
      bulk_run_id: run.id,
      bulk_recipient_id: recipient.id,
      max_attempts: 5,
      payload: {
        broadcastTemplate: {
          name: template.name,
          language: template.language,
          parameterFormat: template.parameterFormat,
          ...variables,
        },
      },
    });
  }

  const { data: queued, error: atomicError } = await supabase.rpc("queue_claimed_whatsapp_campaign", {
    p_run_id: run.id, p_recipients: recipientRows, p_messages: messageRows,
    p_skipped: skipped, p_required_credits: requiredCredits,
  });
  if (!atomicError) {
    if (queued === "retry") return { outcome: "retry", error: "Another campaign to this audience is still sending.", waitingForAudience: true };
    if (queued !== "queued") return { outcome: "failed", error: "This campaign is no longer waiting to send." };
    return { outcome: "queued", total: eligible.length, skipped };
  }
  if (!isMissingFunctionError(atomicError)) {
    // A lost RPC response can still mean the transaction committed. Release
    // only 'queuing' below; an already-running run must never be rebuilt.
    return { outcome: "retry", error: `Couldn't publish this campaign: ${atomicError.message}` };
  }

  // Code-first deployment compatibility until 0108 reaches this database.
  const { error: recipientError } = await supabase.from("bulk_communication_recipients").insert(recipientRows);
  if (recipientError) return { outcome: "retry", error: `Couldn't queue recipients: ${recipientError.message}` };
  const { error: queueError } = await supabase.from("whatsapp_messages").insert(messageRows);
  if (queueError) {
    await supabase
      .from("bulk_communication_recipients")
      .update({ status: "failed", error_message: queueError.message, attempted_at: new Date().toISOString() })
      .eq("run_id", run.id);
    return { outcome: "failed", error: `Couldn't enqueue the campaign: ${queueError.message}` };
  }

  // Flip the campaign's own status to 'running' for display. The messages
  // above are already real, already 'queued', and will be sent by the drain
  // worker regardless of what happens to this UPDATE — claimWhatsAppQueueBatch
  // only ever looks at whatsapp_messages.status, never at its parent run's
  // status. So a failure here (in practice: the pre-check above raced with
  // another campaign for the same group finishing between the check and this
  // update) is cosmetic, not functional — logged, not retried, since retrying
  // would re-run this whole function and insert every recipient a second time.
  const { error: activateError } = await supabase
    .from("bulk_communication_runs")
    .update({
      status: "running",
      total_recipients: eligible.length,
      skipped_no_phone_count: skipped,
      credits_required: requiredCredits,
    })
    .eq("id", run.id)
    .eq("status", "queuing");
  if (activateError) {
    console.error("Broadcast campaign's messages were queued but its status row couldn't be flipped to 'running'", {
      runId: run.id,
      error: activateError.message,
    });
  }

  return { outcome: "queued", total: eligible.length, skipped };
}
