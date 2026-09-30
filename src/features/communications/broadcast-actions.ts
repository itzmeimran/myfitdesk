"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { checkRateLimit } from "@/core/rate-limit";
import { getLiveWhatsAppTemplateCatalog } from "@/features/whatsapp/live-templates";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import { buildBroadcastVariables } from "@/features/communications/broadcast-template";
import { isMissingFunctionError } from "@/core/db/missing-table";

const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  memberIds: z.array(z.string().uuid()).min(1).max(500),
});

export type BroadcastActionResult = { ok: true; message: string; runId?: string } | { ok: false; error: string };

export async function createCommunicationGroup(input: {
  name: string;
  description?: string;
  memberIds: string[];
}): Promise<BroadcastActionResult> {
  const parsed = createGroupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the group details." };

  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can create communication groups." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { ok: false, error: billingError };
  if (!ctx.currentBranch) return { ok: false, error: "Select a branch first." };

  const memberIds = [...new Set(parsed.data.memberIds)];
  const supabase = await createClient();
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .is("deleted_at", null)
    .in("id", memberIds);
  if (membersError) return { ok: false, error: `Couldn't validate the selected members: ${membersError.message}` };
  if ((members ?? []).length !== memberIds.length) {
    return { ok: false, error: "One or more selected members no longer belong to this branch." };
  }

  const { data: group, error: groupError } = await supabase
    .from("communication_groups")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      name: parsed.data.name,
      description: parsed.data.description || null,
      created_by: ctx.userId,
    })
    .select("id")
    .single();
  if (groupError || !group) {
    return {
      ok: false,
      error: groupError?.code === "23505" ? "A group with this name already exists on this branch." : `Couldn't create the group: ${groupError?.message ?? "unknown error"}`,
    };
  }

  const { error: membershipError } = await supabase.from("communication_group_members").insert(
    memberIds.map((memberId) => ({ group_id: group.id, organization_id: ctx.organization.id, member_id: memberId })),
  );
  if (membershipError) {
    await supabase.from("communication_groups").delete().eq("id", group.id);
    return { ok: false, error: `Couldn't add members to the group: ${membershipError.message}` };
  }

  revalidatePath("/dashboard/whatsapp");
  return { ok: true, message: `Created ${parsed.data.name} with ${memberIds.length} members.` };
}

export async function deleteCommunicationGroup(groupId: string): Promise<BroadcastActionResult> {
  if (!z.string().uuid().safeParse(groupId).success) return { ok: false, error: "Invalid group." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can delete communication groups." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("communication_groups")
    .delete()
    .eq("id", groupId)
    .eq("organization_id", ctx.organization.id);
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23503"
          ? "This group is part of campaign history and cannot be deleted. Create a replacement group instead."
          : `Couldn't delete the group: ${error.message}`,
    };
  }
  revalidatePath("/dashboard/whatsapp");
  return { ok: true, message: "Group deleted." };
}

const startBroadcastSchema = z.object({
  groupId: z.string().uuid(),
  templateName: z.string().trim().min(1).max(512),
  language: z.string().trim().min(1).max(32),
  values: z.record(z.string(), z.string().trim().max(1000)),
});

export type BroadcastPreviewResult =
  | {
      ok: true;
      groupName: string;
      eligible: number;
      skipped: number;
      rate: number;
      requiredCredits: number;
      availableCredits: number;
    }
  | { ok: false; error: string };

/** Read-only campaign preflight for the confirmation UI. The start action
 * repeats every check below, so this is informative rather than trusted. */
export async function previewGroupWhatsAppBroadcast(input: {
  groupId: string;
  templateName: string;
  language: string;
  values: Record<string, string>;
}): Promise<BroadcastPreviewResult> {
  const parsed = startBroadcastSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the broadcast details." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can preview a broadcast." };
  if (!ctx.currentBranch) return { ok: false, error: "Select a branch first." };

  const supabase = await createClient();
  const { data: group } = await supabase
    .from("communication_groups")
    .select("id, name")
    .eq("id", parsed.data.groupId)
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .maybeSingle();
  if (!group) return { ok: false, error: "This communication group couldn't be found." };

  const catalog = await getLiveWhatsAppTemplateCatalog(supabase, ctx.organization.id);
  if (!catalog.ok) return { ok: false, error: catalog.error };
  const template = catalog.templates.find(
    (entry) =>
      entry.name === parsed.data.templateName &&
      entry.language === parsed.data.language &&
      entry.status === "APPROVED" &&
      entry.sendableByMyFitDesk,
  );
  if (!template) return { ok: false, error: "This template is no longer approved or broadcast-ready in Meta." };

  const { data: memberships, error: membershipsError } = await supabase
    .from("communication_group_members")
    .select("member_id")
    .eq("group_id", group.id)
    .eq("organization_id", ctx.organization.id);
  if (membershipsError) return { ok: false, error: `Couldn't load the group: ${membershipsError.message}` };
  const memberIds = (memberships ?? []).map((membership) => membership.member_id);
  if (memberIds.length === 0) return { ok: false, error: "This group has no members." };

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("status", "active")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .is("deleted_at", null)
    .in("id", memberIds);
  if (membersError) return { ok: false, error: `Couldn't load recipients: ${membersError.message}` };
  const eligible = (members ?? []).filter((member) => Boolean(member.phone_e164) && !member.whatsapp_opt_out);
  if (eligible.length === 0) return { ok: false, error: "No member in this group has an eligible WhatsApp number and consent." };

  const sample = eligible[0];
  const validation = buildBroadcastVariables(template, parsed.data.values, {
    memberName: `${sample.first_name} ${sample.last_name ?? ""}`.trim() || "Member",
    gymName: ctx.organization.name,
    branchName: ctx.currentBranch.name,
  });
  if ("error" in validation) return { ok: false, error: validation.error };

  const [{ balance }, rate] = await Promise.all([
    getWhatsAppCreditSummary(supabase, ctx.organization.id),
    getWhatsAppCreditRate(supabase, template.category),
  ]);
  return {
    ok: true,
    groupName: group.name,
    eligible: eligible.length,
    skipped: memberIds.length - eligible.length,
    rate,
    requiredCredits: eligible.length * rate,
    availableCredits: balance,
  };
}
export async function startGroupWhatsAppBroadcast(input: {
  groupId: string;
  templateName: string;
  language: string;
  values: Record<string, string>;
}): Promise<BroadcastActionResult> {
  const parsed = startBroadcastSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the broadcast details." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can send a broadcast." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { ok: false, error: billingError };
  if (!ctx.currentBranch) return { ok: false, error: "Select a branch first." };
  if (!(await checkRateLimit(`whatsapp:broadcast:${ctx.organization.id}`, 3, 60_000))) {
    return { ok: false, error: "Too many broadcasts were started recently. Wait a minute and try again." };
  }
  const currentBranch = ctx.currentBranch;

  // Never let an unexpected error escape uncaught from a Server Action — an
  // uncaught throw here surfaces to the caller as a rejected promise inside
  // startTransition, which React can treat as a render-time error and trip
  // the nearest error boundary (dashboard/error.tsx's "Reconnecting…"
  // auto-retry) instead of the plain toast a failed broadcast should show.
  try {
    return await runGroupWhatsAppBroadcast(parsed.data, ctx, currentBranch);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't create the broadcast." };
  }
}

async function runGroupWhatsAppBroadcast(
  parsedData: z.infer<typeof startBroadcastSchema>,
  ctx: Awaited<ReturnType<typeof getSessionContext>>,
  currentBranch: NonNullable<Awaited<ReturnType<typeof getSessionContext>>["currentBranch"]>,
): Promise<BroadcastActionResult> {
  const parsed = { data: parsedData };
  const supabase = await createClient();
  const { data: group, error: groupError } = await supabase
    .from("communication_groups")
    .select("id, name, branch_id")
    .eq("id", parsed.data.groupId)
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", currentBranch.id)
    .maybeSingle();
  if (groupError || !group) return { ok: false, error: "This communication group couldn't be found." };

  const catalog = await getLiveWhatsAppTemplateCatalog(supabase, ctx.organization.id);
  if (!catalog.ok) return { ok: false, error: catalog.error };
  const template = catalog.templates.find(
    (entry) =>
      entry.name === parsed.data.templateName &&
      entry.language === parsed.data.language &&
      entry.status === "APPROVED" &&
      entry.sendableByMyFitDesk,
  );
  if (!template) return { ok: false, error: "This template is no longer approved or broadcast-ready in Meta." };

  const { data: memberships, error: membershipsError } = await supabase
    .from("communication_group_members")
    .select("member_id")
    .eq("group_id", group.id)
    .eq("organization_id", ctx.organization.id);
  if (membershipsError) return { ok: false, error: `Couldn't load the group: ${membershipsError.message}` };
  const memberIds = (memberships ?? []).map((membership) => membership.member_id);
  if (memberIds.length === 0) return { ok: false, error: "This group has no members." };

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, whatsapp_opt_out")
    .eq("status", "active")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", currentBranch.id)
    .is("deleted_at", null)
    .in("id", memberIds);
  if (membersError) return { ok: false, error: `Couldn't load recipients: ${membersError.message}` };

  const eligible = (members ?? []).filter(
    (member): member is typeof member & { phone_e164: string } => Boolean(member.phone_e164) && !member.whatsapp_opt_out,
  );
  const skipped = memberIds.length - eligible.length;
  if (eligible.length === 0) return { ok: false, error: "No member in this group has an eligible WhatsApp number and consent." };

  const [{ balance }, rate] = await Promise.all([
    getWhatsAppCreditSummary(supabase, ctx.organization.id),
    getWhatsAppCreditRate(supabase, template.category),
  ]);
  const requiredCredits = eligible.length * rate;
  if (requiredCredits > balance) {
    return {
      ok: false,
      error: `This broadcast needs ${requiredCredits.toLocaleString("en-IN")} credits; ${balance.toLocaleString("en-IN")} are available.`,
    };
  }

  // Validate EVERY recipient's variables up front, before writing anything.
  // The previous version only checked a sample member and re-derived each
  // real recipient's variables later, inside the messageRows .map() below,
  // throwing uncaught on the first member that failed — by then the run and
  // recipient rows already existed in the database with no whatsapp_messages
  // ever queued for them, leaving an empty campaign permanently stuck
  // 'running' with nothing left to ever complete it. That stuck row is what
  // then made every subsequent broadcast for this org/branch/category/
  // channel fail on bulk_communication_runs_one_active.
  const memberVariables = new Map<string, { namedVariables?: Record<string, string>; positionalValues?: string[] }>();
  for (const member of eligible) {
    const memberName = `${member.first_name} ${member.last_name ?? ""}`.trim() || "Member";
    const validation = buildBroadcastVariables(template, parsed.data.values, {
      memberName,
      gymName: ctx.organization.name,
      branchName: currentBranch.name,
    });
    if ("error" in validation) return { ok: false, error: validation.error };
    memberVariables.set(member.id, validation);
  }

  const { data: run, error: runError } = await supabase
    .from("bulk_communication_runs")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: currentBranch.id,
      initiated_by: ctx.userId,
      channel: "whatsapp",
      category: "broadcast",
      audience_type: "group",
      group_id: group.id,
      message_template: template.body || template.name,
      meta_template_name: template.name,
      template_language: template.language,
      template_category: template.category,
      template_parameter_format: template.parameterFormat,
      template_parameters: parsed.data.values,
      total_recipients: eligible.length,
      skipped_no_phone_count: skipped,
    })
    .select("id")
    .single();
  if (runError || !run) {
    // bulk_communication_runs_one_active (migration 0059) is what actually
    // blocks a second concurrent broadcast for this org/branch/category/
    // channel — surface it as the reason it is, never the raw Postgres
    // constraint-violation text.
    if (runError?.code === "23505") {
      return {
        ok: false,
        error: "A WhatsApp broadcast is already in progress for this branch. Wait for it to finish (check Message History), then try again.",
      };
    }
    return { ok: false, error: `Couldn't create the broadcast: ${runError?.message ?? "unknown error"}` };
  }

  const { data: recipientRows, error: recipientError } = await supabase
    .from("bulk_communication_recipients")
    .insert(
      eligible.map((member) => ({
        run_id: run.id,
        organization_id: ctx.organization.id,
        member_id: member.id,
        member_name: `${member.first_name} ${member.last_name ?? ""}`.trim(),
        phone_e164: member.phone_e164,
      })),
    )
    .select("id, member_id");
  if (recipientError || !recipientRows) {
    await supabase.from("bulk_communication_runs").delete().eq("id", run.id);
    return { ok: false, error: `Couldn't queue recipients: ${recipientError?.message ?? "unknown error"}` };
  }

  const memberById = new Map(eligible.map((member) => [member.id, member]));
  const messageRows = recipientRows.map((recipient) => {
    const member = memberById.get(recipient.member_id)!;
    const variables = memberVariables.get(recipient.member_id)!;
    return {
      organization_id: ctx.organization.id,
      member_id: member.id,
      phone_number_e164: member.phone_e164,
      template_name: template.name,
      template_key: null,
      message_type: "template" as const,
      status: "queued" as const,
      category: template.category,
      origin: "bulk" as const,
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
    };
  });

  const { error: queueError } = await supabase.from("whatsapp_messages").insert(messageRows);
  if (queueError) {
    await supabase
      .from("bulk_communication_recipients")
      .update({ status: "failed", error_message: queueError.message, attempted_at: new Date().toISOString() })
      .eq("run_id", run.id);
    await supabase.rpc("refresh_bulk_communication_run", { p_run_id: run.id });
    return { ok: false, error: `Couldn't enqueue the broadcast: ${queueError.message}` };
  }

  revalidatePath("/dashboard/whatsapp");
  return {
    ok: true,
    runId: run.id,
    message: `Queued ${eligible.length} private WhatsApp message${eligible.length === 1 ? "" : "s"} to ${group.name}.`,
  };
}

const scheduleBroadcastSchema = startBroadcastSchema.extend({
  // Always sent as a UTC instant (the client converts the owner's local
  // picked date/time before calling this) — comparisons on the database side
  // (claim_due_broadcast_campaigns) are pure UTC `scheduled_at <= now()`.
  // `timezone` is display-only, stored so the campaign list can show the
  // owner what wall-clock time they actually picked.
  scheduledAt: z.string().datetime(),
  timezone: z.string().trim().min(1).max(64),
});

/**
 * Creates a 'scheduled' campaign row — no recipients, no whatsapp_messages
 * rows, no credits touched. Everything that can change between now and the
 * scheduled moment (who's still in the group, who opted out since, whether
 * the template is still Meta-approved, whether there's still enough credit)
 * is deliberately NOT resolved here — see expandClaimedBroadcastCampaign,
 * which re-checks every one of those at the moment claim_due_broadcast_
 * campaigns actually claims this row. This function only validates that the
 * request COULD work right now, as an early error rather than a promise.
 */
export async function scheduleGroupWhatsAppBroadcast(input: {
  groupId: string;
  templateName: string;
  language: string;
  values: Record<string, string>;
  scheduledAt: string;
  timezone: string;
}): Promise<BroadcastActionResult> {
  const parsed = scheduleBroadcastSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the broadcast details." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can schedule a broadcast." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { ok: false, error: billingError };
  if (!ctx.currentBranch) return { ok: false, error: "Select a branch first." };

  const scheduledAt = new Date(parsed.data.scheduledAt);
  if (Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
    return { ok: false, error: "Pick a date and time in the future." };
  }
  // A day out is plenty of runway for a real gym campaign and keeps a typo
  // (wrong year) from silently parking a campaign for a decade.
  if (scheduledAt.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) {
    return { ok: false, error: "Schedule within the next year." };
  }
  if (!(await checkRateLimit(`whatsapp:broadcast:schedule:${ctx.organization.id}`, 10, 60_000))) {
    return { ok: false, error: "Too many campaigns were scheduled recently. Wait a minute and try again." };
  }

  const supabase = await createClient();
  const { data: group, error: groupError } = await supabase
    .from("communication_groups")
    .select("id, name, branch_id")
    .eq("id", parsed.data.groupId)
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .maybeSingle();
  if (groupError || !group) return { ok: false, error: "This communication group couldn't be found." };

  const catalog = await getLiveWhatsAppTemplateCatalog(supabase, ctx.organization.id);
  if (!catalog.ok) return { ok: false, error: catalog.error };
  const template = catalog.templates.find(
    (entry) =>
      entry.name === parsed.data.templateName &&
      entry.language === parsed.data.language &&
      entry.status === "APPROVED" &&
      entry.sendableByMyFitDesk,
  );
  if (!template) return { ok: false, error: "This template is no longer approved or broadcast-ready in Meta." };

  // Validate the supplied values are structurally complete now, using the
  // gym/branch names as the sample context — the real per-member values are
  // rebuilt fresh at execution time, but a genuinely missing required
  // variable is worth catching before scheduling rather than at 7pm tonight.
  const validation = buildBroadcastVariables(template, parsed.data.values, {
    memberName: "Member",
    gymName: ctx.organization.name,
    branchName: ctx.currentBranch.name,
  });
  if ("error" in validation) return { ok: false, error: validation.error };

  const { count: memberCount } = await supabase
    .from("communication_group_members")
    .select("member_id", { count: "exact", head: true })
    .eq("group_id", group.id)
    .eq("organization_id", ctx.organization.id);
  if (!memberCount) return { ok: false, error: "This group has no members." };

  const rate = await getWhatsAppCreditRate(supabase, template.category);

  const { data: run, error: runError } = await supabase
    .from("bulk_communication_runs")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      initiated_by: ctx.userId,
      channel: "whatsapp",
      category: "broadcast",
      audience_type: "group",
      group_id: group.id,
      message_template: template.body || template.name,
      meta_template_name: template.name,
      template_language: template.language,
      template_category: template.category,
      template_parameter_format: template.parameterFormat,
      template_parameters: parsed.data.values,
      total_recipients: memberCount,
      status: "scheduled",
      scheduled_at: scheduledAt.toISOString(),
      timezone: parsed.data.timezone,
      credits_required: memberCount * rate,
    })
    .select("id")
    .single();
  if (runError || !run) return { ok: false, error: `Couldn't schedule the broadcast: ${runError?.message ?? "unknown error"}` };

  revalidatePath("/dashboard/whatsapp");
  return {
    ok: true,
    runId: run.id,
    message: `Scheduled a broadcast to ${group.name} for ${scheduledAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.`,
  };
}

/**
 * Cancels a campaign the owner scheduled. A still-'scheduled' row is
 * cancelled outright; a 'queuing'/'running' one has its remaining pending
 * work cancelled without touching whatever has already been sent — see
 * cancel_broadcast_campaign (migration 0085) for exactly what moves.
 */
export async function cancelBroadcastCampaign(runId: string): Promise<BroadcastActionResult> {
  if (!z.string().uuid().safeParse(runId).success) return { ok: false, error: "Invalid campaign." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can cancel a campaign." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("cancel_broadcast_campaign", { p_run_id: runId });
  if (error) {
    if (isMissingFunctionError(error)) {
      return { ok: false, error: "Cancelling campaigns needs migration 0085 applied to this deployment." };
    }
    return {
      ok: false,
      error:
        error.code === "42501"
          ? "This campaign doesn't belong to your gym."
          : error.code === "22023"
            ? "This campaign already finished and can't be cancelled."
            : `Couldn't cancel this campaign: ${error.message}`,
    };
  }
  if (!data) return { ok: false, error: "This campaign couldn't be found." };

  revalidatePath("/dashboard/whatsapp");
  return { ok: true, message: "Campaign cancelled. Anything already sent was not undone." };
}

