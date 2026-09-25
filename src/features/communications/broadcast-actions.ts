"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { checkRateLimit } from "@/core/rate-limit";
import { getLiveWhatsAppTemplateCatalog, type LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";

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

const MEMBER_NAME_KEYS = new Set(["name", "member_name", "customer_name"]);
const GYM_NAME_KEYS = new Set(["gym", "gym_name", "to_gym_name", "contact_gym_name"]);
const BRANCH_NAME_KEYS = new Set(["branch", "branch_name"]);

function valueForParameter(
  key: string,
  supplied: Record<string, string>,
  context: { memberName: string; gymName: string; branchName: string },
): string | null {
  if (MEMBER_NAME_KEYS.has(key)) return context.memberName;
  if (GYM_NAME_KEYS.has(key)) return context.gymName;
  if (BRANCH_NAME_KEYS.has(key)) return context.branchName;
  const value = supplied[key]?.trim();
  return value ? value : null;
}

function buildBroadcastVariables(
  template: LiveWhatsAppTemplate,
  supplied: Record<string, string>,
  context: { memberName: string; gymName: string; branchName: string },
): { namedVariables?: Record<string, string>; positionalValues?: string[] } | { error: string } {
  if (template.parameterFormat === "named") {
    const values: Record<string, string> = {};
    for (const name of template.parameterNames) {
      const value = valueForParameter(name, supplied, context);
      if (!value) return { error: `The template value "${name}" is required.` };
      values[name] = value;
    }
    return { namedVariables: values };
  }

  const values: string[] = [];
  for (let index = 1; index <= template.parameterCount; index += 1) {
    const value = supplied[String(index)]?.trim();
    if (!value) return { error: `Template variable {{${index}}} is required.` };
    values.push(value);
  }
  return { positionalValues: values };
}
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

