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
  name: z.string().trim().min(1, "Give this audience a name.").max(80, "Keep the name under 80 characters."),
  description: z.string().trim().max(240).optional(),
  memberIds: z.array(z.string().uuid()).min(1, "Select at least one member.").max(500, "An audience can hold up to 500 members."),
});

export type BroadcastActionResult =
  | { ok: true; message: string; runId?: string; groupId?: string }
  | { ok: false; error: string };

type OwnerContext = Awaited<ReturnType<typeof getSessionContext>>;

/** Common gate for every audience write: owner only, billing in good
 * standing, and a branch selected. Returns the error to show, or null. */
function audienceWriteError(ctx: OwnerContext): string | null {
  if (ctx.role !== "owner") return "Only the gym owner can manage audiences.";
  const billingError = billingWriteError(ctx);
  if (billingError) return billingError;
  if (!ctx.currentBranch) return "Select a branch first.";
  return null;
}

async function assertMembersBelongToBranch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ctx: OwnerContext,
  memberIds: string[],
): Promise<string | null> {
  const { data: members, error } = await supabase
    .from("members")
    .select("id")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch!.id)
    .is("deleted_at", null)
    .in("id", memberIds);
  if (error) return `Couldn't validate the selected members: ${error.message}`;
  if ((members ?? []).length !== memberIds.length) return "One or more selected members no longer belong to this branch.";
  return null;
}

const NO_ELIGIBLE_RECIPIENTS =
  "No one in this audience can receive WhatsApp messages right now — they're opted out, have no mobile number, or are no longer active.";
const DUPLICATE_NAME_ERROR = "You already have an audience with this name.";

/** Inserts the audience row and its members; removes the row again if the
 * members can't be written, so a half-created audience never lingers. */
async function insertAudience(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ctx: OwnerContext,
  name: string,
  description: string | null,
  memberIds: string[],
): Promise<{ ok: true; groupId: string } | { ok: false; error: string; duplicateName?: boolean }> {
  const { data: group, error: groupError } = await supabase
    .from("communication_groups")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch!.id,
      name,
      description,
      created_by: ctx.userId,
    })
    .select("id")
    .single();
  if (groupError || !group) {
    if (groupError?.code === "23505") return { ok: false, error: DUPLICATE_NAME_ERROR, duplicateName: true };
    return { ok: false, error: `Couldn't create the audience: ${groupError?.message ?? "unknown error"}` };
  }

  const { error: membershipError } = await supabase.from("communication_group_members").insert(
    memberIds.map((memberId) => ({ group_id: group.id, organization_id: ctx.organization.id, member_id: memberId })),
  );
  if (membershipError) {
    await supabase.from("communication_groups").delete().eq("id", group.id);
    return { ok: false, error: `Couldn't add members to the audience: ${membershipError.message}` };
  }
  return { ok: true, groupId: group.id };
}

export async function createCommunicationGroup(input: {
  name: string;
  description?: string;
  memberIds: string[];
}): Promise<BroadcastActionResult> {
  const parsed = createGroupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the audience details." };

  const ctx = await getSessionContext();
  const gateError = audienceWriteError(ctx);
  if (gateError) return { ok: false, error: gateError };

  const memberIds = [...new Set(parsed.data.memberIds)];
  const supabase = await createClient();
  const membersError = await assertMembersBelongToBranch(supabase, ctx, memberIds);
  if (membersError) return { ok: false, error: membersError };

  const created = await insertAudience(supabase, ctx, parsed.data.name, parsed.data.description || null, memberIds);
  if (!created.ok) return { ok: false, error: created.error };

  revalidatePath("/dashboard/whatsapp");
  return {
    ok: true,
    groupId: created.groupId,
    message: `Created ${parsed.data.name} with ${memberIds.length} ${memberIds.length === 1 ? "member" : "members"}.`,
  };
}

const updateGroupSchema = createGroupSchema.extend({ groupId: z.string().uuid() });

/** Renames an audience and/or changes who is in it. Anything already
 * scheduled for this audience picks up the new members, because recipients
 * are resolved at the scheduled moment, not at scheduling time. */
export async function updateCommunicationGroup(input: {
  groupId: string;
  name: string;
  memberIds: string[];
}): Promise<BroadcastActionResult> {
  const parsed = updateGroupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the audience details." };

  const ctx = await getSessionContext();
  const gateError = audienceWriteError(ctx);
  if (gateError) return { ok: false, error: gateError };

  const memberIds = [...new Set(parsed.data.memberIds)];
  const supabase = await createClient();
  const { data: group } = await supabase
    .from("communication_groups")
    .select("id")
    .eq("id", parsed.data.groupId)
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch!.id)
    .maybeSingle();
  if (!group) return { ok: false, error: "This audience couldn't be found." };

  const membersError = await assertMembersBelongToBranch(supabase, ctx, memberIds);
  if (membersError) return { ok: false, error: membersError };

  // Name first: a duplicate-name failure is the cheap, likely one, and it
  // should leave the membership untouched.
  const { error: nameError } = await supabase
    .from("communication_groups")
    .update({ name: parsed.data.name })
    .eq("id", group.id)
    .eq("organization_id", ctx.organization.id);
  if (nameError) {
    return { ok: false, error: nameError.code === "23505" ? DUPLICATE_NAME_ERROR : `Couldn't save the audience: ${nameError.message}` };
  }

  const { data: current, error: currentError } = await supabase
    .from("communication_group_members")
    .select("member_id")
    .eq("group_id", group.id)
    .eq("organization_id", ctx.organization.id)
    .limit(1000);
  if (currentError) return { ok: false, error: `Couldn't read the current members: ${currentError.message}` };

  const existing = new Set((current ?? []).map((row) => row.member_id));
  const wanted = new Set(memberIds);
  const toAdd = memberIds.filter((id) => !existing.has(id));
  const toRemove = [...existing].filter((id) => !wanted.has(id));

  if (toAdd.length > 0) {
    const { error } = await supabase.from("communication_group_members").insert(
      toAdd.map((memberId) => ({ group_id: group.id, organization_id: ctx.organization.id, member_id: memberId })),
    );
    if (error) return { ok: false, error: `Couldn't add members: ${error.message}` };
  }
  if (toRemove.length > 0) {
    const { error } = await supabase
      .from("communication_group_members")
      .delete()
      .eq("group_id", group.id)
      .eq("organization_id", ctx.organization.id)
      .in("member_id", toRemove);
    if (error) return { ok: false, error: `Couldn't remove members: ${error.message}` };
  }

  revalidatePath("/dashboard/whatsapp");
  return { ok: true, groupId: group.id, message: `Saved ${parsed.data.name} — ${memberIds.length} ${memberIds.length === 1 ? "member" : "members"}.` };
}

/** A copy of an audience under a free "… copy" / "… copy 2" name. */
export async function duplicateCommunicationGroup(groupId: string): Promise<BroadcastActionResult> {
  if (!z.string().uuid().safeParse(groupId).success) return { ok: false, error: "Invalid audience." };
  const ctx = await getSessionContext();
  const gateError = audienceWriteError(ctx);
  if (gateError) return { ok: false, error: gateError };

  const supabase = await createClient();
  const { data: group } = await supabase
    .from("communication_groups")
    .select("id, name, description")
    .eq("id", groupId)
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch!.id)
    .maybeSingle();
  if (!group) return { ok: false, error: "This audience couldn't be found." };

  const { data: memberships, error: membershipsError } = await supabase
    .from("communication_group_members")
    .select("member_id")
    .eq("group_id", group.id)
    .eq("organization_id", ctx.organization.id)
    .limit(1000);
  if (membershipsError) return { ok: false, error: `Couldn't read the members: ${membershipsError.message}` };
  const memberIds = (memberships ?? []).map((row) => row.member_id);
  if (memberIds.length === 0) return { ok: false, error: "This audience has no members to copy." };

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const suffix = attempt === 1 ? " copy" : ` copy ${attempt}`;
    const name = `${group.name.slice(0, 80 - suffix.length)}${suffix}`;
    const created = await insertAudience(supabase, ctx, name, group.description, memberIds);
    if (created.ok) {
      revalidatePath("/dashboard/whatsapp");
      return { ok: true, groupId: created.groupId, message: `Duplicated as ${name}.` };
    }
    if (!created.duplicateName) return { ok: false, error: created.error };
  }
  return { ok: false, error: "Couldn't find a free name for the copy. Rename an existing copy and try again." };
}

export async function deleteCommunicationGroup(groupId: string): Promise<BroadcastActionResult> {
  if (!z.string().uuid().safeParse(groupId).success) return { ok: false, error: "Invalid audience." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can delete audiences." };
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
          ? "This audience is part of broadcast history, so it can't be deleted. Create a new audience instead."
          : `Couldn't delete the audience: ${error.message}`,
    };
  }
  revalidatePath("/dashboard/whatsapp");
  return { ok: true, message: "Audience deleted." };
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
      total: number;
      eligible: number;
      skipped: number;
      /** Why the skipped members were skipped — each is counted in exactly one. */
      skipReasons: { optedOut: number; noNumber: number; inactive: number };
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
  if (!group) return { ok: false, error: "This audience couldn't be found." };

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
  if (membershipsError) return { ok: false, error: `Couldn't load the audience: ${membershipsError.message}` };
  const memberIds = (memberships ?? []).map((membership) => membership.member_id);
  if (memberIds.length === 0) return { ok: false, error: "This audience has no members." };

  // Every member of the audience, whatever their state, so the review can say
  // why each skipped one was skipped. Eligibility itself is unchanged: an
  // active, non-deleted member with a number who hasn't opted out.
  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("first_name, last_name, phone_e164, whatsapp_opt_out, status, deleted_at")
    .eq("organization_id", ctx.organization.id)
    .eq("branch_id", ctx.currentBranch.id)
    .in("id", memberIds);
  if (membersError) return { ok: false, error: `Couldn't load recipients: ${membersError.message}` };
  const skipReasons = { optedOut: 0, noNumber: 0, inactive: 0 };
  const eligible: NonNullable<typeof members> = [];
  for (const member of members ?? []) {
    if (member.status !== "active" || member.deleted_at) skipReasons.inactive += 1;
    else if (member.whatsapp_opt_out) skipReasons.optedOut += 1;
    else if (!member.phone_e164) skipReasons.noNumber += 1;
    else eligible.push(member);
  }
  // Anyone in the audience the query no longer returns (moved off this branch).
  skipReasons.inactive += memberIds.length - (members ?? []).length;
  if (eligible.length === 0) return { ok: false, error: NO_ELIGIBLE_RECIPIENTS };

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
    total: memberIds.length,
    eligible: eligible.length,
    skipped: memberIds.length - eligible.length,
    skipReasons,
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
  if (groupError || !group) return { ok: false, error: "This audience couldn't be found." };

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
  if (membershipsError) return { ok: false, error: `Couldn't load the audience: ${membershipsError.message}` };
  const memberIds = (memberships ?? []).map((membership) => membership.member_id);
  if (memberIds.length === 0) return { ok: false, error: "This audience has no members." };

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
  if (eligible.length === 0) return { ok: false, error: NO_ELIGIBLE_RECIPIENTS };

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
  if (groupError || !group) return { ok: false, error: "This audience couldn't be found." };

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
  if (!memberCount) return { ok: false, error: "This audience has no members." };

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
    message: `Scheduled a broadcast to ${group.name} for ${scheduledAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}.`,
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

