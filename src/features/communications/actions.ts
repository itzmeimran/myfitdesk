"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { isMissingFunctionError } from "@/core/db/missing-table";
import { checkRateLimit } from "@/core/rate-limit";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import type { BulkReminderCategory } from "@/core/membership/status";
import { smsTemplateIdFor } from "@/core/sms/config";
import { sendTemplateSms } from "@/core/sms/msg91";
import { sendWhatsAppMessage } from "@/features/whatsapp/messaging-service";
import { WHATSAPP_TEMPLATES, type WhatsAppTemplateKey } from "@/features/whatsapp/templates";
import { getLiveWhatsAppTemplateCatalog, type LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import { findManagedMappingForInternalKey } from "@/features/whatsapp/meta-managed-templates";
import { getWhatsAppCreditRate, getWhatsAppCreditSummary } from "@/features/whatsapp/credits";
import {
  listBulkReminderCandidates,
  getBulkMessageTemplates,
  listBranchMembersForBroadcast,
  type BulkCandidate,
  type BroadcastMember,
} from "./queries";
import { BULK_CATEGORY_LABELS, type TemplateVars } from "./templates";

type Channel = "sms" | "whatsapp";

function requireOwner(role: string): string | null {
  return role === "owner" ? null : "Only the gym owner can send bulk reminders.";
}

export type BroadcastAudienceResult =
  | { ok: true; members: BroadcastMember[]; truncated: boolean }
  | { ok: false; error: string };

/**
 * Backs the message library composer's "Add all members on this branch"
 * audience option (see features/communications/components/MessageTemplateLibrary.tsx).
 * Read-only — no role gate beyond what getSessionContext/RLS already apply,
 * matching searchMembersForPayment's own precedent (features/payments/
 * global-payment-actions.ts), since this exposes nothing a member search
 * already available on this branch doesn't.
 */
export async function listAllBranchMembersForBroadcast(): Promise<BroadcastAudienceResult> {
  const ctx = await getSessionContext();
  if (!ctx.currentBranch) return { ok: false, error: "No branch selected." };

  const supabase = await createClient();
  try {
    const { members, truncated } = await listBranchMembersForBroadcast(
      supabase,
      ctx.organization.id,
      ctx.currentBranch.id,
      ctx.currentBranch.timezone ?? ctx.organization.default_timezone,
      ctx.organization.grace_period_days,
    );
    return { ok: true, members, truncated };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't load members." };
  }
}

const startSchema = z.object({
  category: z.enum(["due", "expiring_soon", "expired"]),
  channel: z.enum(["sms", "whatsapp"]),
});

export type StartBulkCommunicationResult =
  | { ok: true; runId: string; total: number; skippedNoPhone: number }
  | { ok: false; error: string };

/**
 * Resolves recipients, snapshots the message template, and creates the run +
 * one recipient row per eligible member — req 6/8's audit trail starts here.
 * Deliberately does NOT send anything itself: see
 * processBulkCommunicationBatch for why sending happens in small polled
 * chunks instead of one long request.
 */
export async function startBulkCommunication(input: {
  category: BulkReminderCategory;
  channel: Channel;
}): Promise<StartBulkCommunicationResult> {
  const parsed = startSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };
  const { category, channel } = parsed.data;

  const ctx = await getSessionContext();
  const roleError = requireOwner(ctx.role);
  if (roleError) return { ok: false, error: roleError };
  const billingError = billingWriteError(ctx);
  if (billingError) return { ok: false, error: billingError };
  if (!ctx.currentBranch) return { ok: false, error: "No branch selected." };

  // A handful of starts per minute is plenty for a real owner clicking
  // Send a few times; well below what a mis-click loop could otherwise do.
  if (!(await checkRateLimit(`bulk-comm:start:${ctx.organization.id}`, 6, 60_000))) {
    return { ok: false, error: "Too many bulk sends started recently. Wait a minute and try again." };
  }

  const supabase = await createClient();

  const whatsappTemplateKey: WhatsAppTemplateKey =
    category === "due" ? "membership_due" : category === "expired" ? "membership_expired" : "membership_expiry";
  let liveWhatsAppTemplate: LiveWhatsAppTemplate | null = null;

  if (channel === "whatsapp") {
    const catalog = await getLiveWhatsAppTemplateCatalog(supabase, ctx.organization.id);
    if (!catalog.ok) return { ok: false, error: catalog.error };
    const metaName =
      catalog.senderMode === "managed"
        ? findManagedMappingForInternalKey(whatsappTemplateKey)?.metaTemplateName
        : WHATSAPP_TEMPLATES[whatsappTemplateKey].name;
    liveWhatsAppTemplate = catalog.templates.find(
      (template) => template.name === metaName && template.status === "APPROVED" && template.sendableByMyFitDesk,
    ) ?? null;
    if (!liveWhatsAppTemplate) {
      return { ok: false, error: `The ${BULK_CATEGORY_LABELS[category]} WhatsApp template is not approved and sendable on the active Meta account.` };
    }
  }

  if (channel === "sms" && !smsTemplateIdFor(category)) {
    return { ok: false, error: `SMS isn't configured for ${BULK_CATEGORY_LABELS[category].toLowerCase()} yet.` };
  }

  const candidatesByCategory = await listBulkReminderCandidates(
    supabase,
    ctx.organization.id,
    ctx.currentBranch.id,
    ctx.currentBranch.timezone,
    ctx.organization.grace_period_days,
  );
  const candidates = candidatesByCategory[category];
  // WhatsApp consent (spec section 11) only ever excludes the WhatsApp
  // channel — an opted-out member can still receive SMS, since opting out
  // of WhatsApp is not the same as opting out of every channel this app has.
  const eligible = candidates.filter(
    (c): c is BulkCandidate & { phone: string } => Boolean(c.phone) && !(channel === "whatsapp" && c.whatsappOptedOut),
  );
  const skippedNoPhone = candidates.length - eligible.length;

  if (eligible.length === 0) {
    return {
      ok: false,
      error:
        candidates.length === 0
          ? `No ${BULK_CATEGORY_LABELS[category].toLowerCase()} right now.`
          : channel === "whatsapp" && candidates.every((c) => c.whatsappOptedOut || !c.phone)
            ? `Every member in ${BULK_CATEGORY_LABELS[category].toLowerCase()} is missing a mobile number or has opted out of WhatsApp.`
            : `Every member in ${BULK_CATEGORY_LABELS[category].toLowerCase()} is missing a mobile number.`,
    };
  }

  // Block the campaign outright rather than let it start and trickle into
  // per-recipient "insufficient credits" failures partway through (spec
  // section 9 — "if credits are insufficient, block the campaign"). This is
  // the authoritative check; SendBulkMessageSheet's own precheck is the same
  // arithmetic shown ahead of time so an owner isn't surprised by this
  // refusal, but a client that skipped straight to this action would still
  // be refused here.
  if (channel === "whatsapp") {
    const [{ balance }, rate] = await Promise.all([
      getWhatsAppCreditSummary(supabase, ctx.organization.id),
      getWhatsAppCreditRate(supabase, liveWhatsAppTemplate!.category),
    ]);
    const required = eligible.length * rate;
    if (required > balance) {
      return {
        ok: false,
        error: `Not enough WhatsApp credits: this send needs ${required.toLocaleString("en-IN")}, you have ${balance.toLocaleString("en-IN")}. Recharge ${(required - balance).toLocaleString("en-IN")} more credits and try again.`,
      };
    }
  }

  const templates = await getBulkMessageTemplates(supabase, ctx.organization.id);

  const { data: run, error: runError } = await supabase
    .from("bulk_communication_runs")
    .insert({
      organization_id: ctx.organization.id,
      branch_id: ctx.currentBranch.id,
      initiated_by: ctx.userId,
      channel,
      category,
      message_template: channel === "whatsapp" ? liveWhatsAppTemplate!.body || liveWhatsAppTemplate!.name : templates[category],
      meta_template_name: liveWhatsAppTemplate?.name ?? null,
      template_language: liveWhatsAppTemplate?.language ?? null,
      template_category: liveWhatsAppTemplate?.category ?? null,
      template_parameter_format: liveWhatsAppTemplate?.parameterFormat ?? null,
      total_recipients: eligible.length,
      skipped_no_phone_count: skippedNoPhone,
    })
    .select("id")
    .single();

  if (runError) {
    // The partial unique index (bulk_communication_runs_one_active) is what
    // actually turns a duplicate-click / two-tabs race into this, not a
    // client-side guard alone (req 12).
    if (runError.code === "23505") {
      return { ok: false, error: "A bulk send for this category and channel is already in progress." };
    }
    return { ok: false, error: `Couldn't start the bulk send: ${runError.message}` };
  }

  const recipientRows = eligible.map((c) => ({
    run_id: run.id,
    organization_id: ctx.organization.id,
    member_id: c.memberId,
    subscription_id: c.subscriptionId,
    member_name: c.name,
    phone_e164: c.phone,
  }));

  const { data: createdRecipients, error: recipientsError } = await supabase
    .from("bulk_communication_recipients")
    .insert(recipientRows)
    .select("id, member_id");
  if (recipientsError || !createdRecipients) {
    // Don't leave an empty, permanently-'running' row sitting under the
    // unique index and blocking every future attempt at this category.
    await supabase.from("bulk_communication_runs").delete().eq("id", run.id);
    return { ok: false, error: `Couldn't queue recipients: ${recipientsError?.message ?? "unknown error"}` };
  }

  if (channel === "whatsapp") {
    const candidateByMember = new Map(eligible.map((candidate) => [candidate.memberId, candidate]));
    const messageRows = createdRecipients.map((recipient) => {
      const candidate = candidateByMember.get(recipient.member_id)!;
      const variables =
        whatsappTemplateKey === "membership_due"
          ? [candidate.name, ctx.organization.name]
          : [candidate.name, ctx.organization.name, candidate.endDate ? formatIsoDateForDisplay(candidate.endDate) : ""];
      const namedVariables =
        whatsappTemplateKey === "membership_expiry"
          ? {
              name: candidate.name,
              plan_name: candidate.planName ?? "Membership",
              gym_name: ctx.organization.name,
              date: candidate.endDate ? formatIsoDateForDisplay(candidate.endDate) : "",
              contact_gym_name: ctx.organization.name,
            }
          : undefined;
      return {
        organization_id: ctx.organization.id,
        member_id: candidate.memberId,
        subscription_id: candidate.subscriptionId,
        phone_number_e164: candidate.phone,
        template_name: WHATSAPP_TEMPLATES[whatsappTemplateKey].name,
        template_key: whatsappTemplateKey,
        message_type: "template" as const,
        status: "queued" as const,
        category: liveWhatsAppTemplate!.category,
        origin: "bulk" as const,
        bulk_run_id: run.id,
        bulk_recipient_id: recipient.id,
        payload: { variables, namedVariables },
        max_attempts: 5,
      };
    });
    const { error: queueError } = await supabase.from("whatsapp_messages").insert(messageRows);
    if (queueError) {
      await supabase
        .from("bulk_communication_recipients")
        .update({ status: "failed", error_message: queueError.message, attempted_at: new Date().toISOString() })
        .eq("run_id", run.id);
      await supabase.rpc("refresh_bulk_communication_run", { p_run_id: run.id });
      return { ok: false, error: `Couldn't enqueue the WhatsApp campaign: ${queueError.message}` };
    }
  }

  revalidatePath("/dashboard/communications");
  revalidatePath("/dashboard/whatsapp");
  return { ok: true, runId: run.id, total: eligible.length, skippedNoPhone };
}

export type BulkBatchProgress = {
  done: boolean;
  total: number;
  sent: number;
  failed: number;
  pending: number;
  skippedNoPhone: number;
};
export type BulkBatchResult = BulkBatchProgress | { error: string };

const BATCH_SIZE: Record<Channel, number> = { sms: 8, whatsapp: 4 };
// Deliberately under sendWhatsAppMessage's own internal 30/minute-per-org
// limiter, so a bulk run backs off before individual sends start failing on
// it — the recipient just stays 'pending' for the next poll to pick up
// (req 6's "avoid API rate-limit problems", not "fail fast and move on").
const RATE_LIMIT: Record<Channel, { limit: number; windowMs: number }> = {
  whatsapp: { limit: 20, windowMs: 60_000 },
  sms: { limit: 40, windowMs: 60_000 },
};

/**
 * Processes one small SMS chunk and reports progress. WhatsApp runs are
 * only summarized here: their delivery is owned by whatsapp_messages and
 * the background queue worker, so closing the browser cannot stop them.
 *
 * The claim itself (`status = 'pending' -> 'sending'` in one UPDATE) is what
 * makes a duplicate/concurrent call for the same run safe: only rows still
 * 'pending' are picked up, so two overlapping calls can never both send the
 * same recipient (req 6's "prevent accidental duplicate sends").
 */
export async function processBulkCommunicationBatch(runId: string): Promise<BulkBatchResult> {
  const parsedId = z.string().uuid().safeParse(runId);
  if (!parsedId.success) return { error: "Invalid run." };

  const ctx = await getSessionContext();
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };

  const supabase = await createClient();

  const { data: run, error: runError } = await supabase
    .from("bulk_communication_runs")
    .select("id, organization_id, branch_id, channel, category, status, total_recipients, skipped_no_phone_count")
    .eq("id", parsedId.data)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (runError) return { error: runError.message };
  if (!run) return { error: "This bulk send couldn't be found." };

  // General broadcasts are owned by the durable WhatsApp queue worker.
  // This legacy polling action remains the SMS/status-reminder worker only;
  // narrowing here also protects the category-specific template code below.
  if (run.category === "broadcast" || run.channel === "whatsapp") {
    return summarize(supabase, run);
  }

  if (run.status !== "running") {
    return summarize(supabase, run);
  }

  const { claimed, error: claimError } = await claimBatch(supabase, run.id, BATCH_SIZE[run.channel]);
  if (claimError) return { error: claimError };

  if (claimed && claimed.length > 0) {
    const [{ data: org }, { data: branch }] = await Promise.all([
      supabase.from("organizations").select("name").eq("id", run.organization_id).single(),
      supabase.from("branches").select("name").eq("id", run.branch_id).single(),
    ]);

    const subIds = [
      ...new Set(claimed.map((r) => r.subscription_id).filter((id): id is string => Boolean(id))),
    ];
    const subsById = new Map<string, { plan_name_snapshot: string; end_date: string }>();
    if (subIds.length > 0) {
      const { data: subs } = await supabase
        .from("member_subscriptions")
        .select("id, plan_name_snapshot, end_date")
        .in("id", subIds);
      for (const s of subs ?? []) subsById.set(s.id, s);
    }

    const budget = RATE_LIMIT[run.channel];

    for (const [index, recipient] of claimed.entries()) {
      const allowed = await checkRateLimit(`bulk-comm:send:${run.channel}:${run.organization_id}`, budget.limit, budget.windowMs);
      if (!allowed) {
        // Back off rather than burn the attempt as a failure — release this
        // recipient AND every one after it in the batch, so the next poll (a
        // few seconds later) resumes them.
        //
        // Releasing the whole remainder is the fix for a real stall: before
        // migration 0072 only `recipient` went back to 'pending' and the rest
        // of the claim stayed 'sending' with nothing left to send it, which
        // `summarize` counts as outstanding forever — so the run could never
        // reach `done`. The stale-claim window in the claim function would now
        // recover them eventually; this makes it seconds instead of minutes.
        await releaseClaims(
          supabase,
          claimed.slice(index).map((r) => r.id),
        );
        break;
      }

      const sub = recipient.subscription_id ? subsById.get(recipient.subscription_id) : undefined;
      const vars: TemplateVars = {
        memberName: recipient.member_name,
        gymName: org?.name ?? "your gym",
        branchName: branch?.name ?? "",
        expiryDate: sub ? formatIsoDateForDisplay(sub.end_date) : "",
        planName: sub?.plan_name_snapshot ?? "",
      };

      const outcome = await sendOne(run.channel, run.category, run.organization_id, recipient.member_id, recipient.phone_e164, vars);

      await supabase
        .from("bulk_communication_recipients")
        .update({
          status: outcome.ok ? "sent" : "failed",
          error_message: outcome.ok ? null : outcome.error,
          provider_message_id: outcome.ok ? (outcome.messageId ?? null) : null,
          attempted_at: new Date().toISOString(),
        })
        .eq("id", recipient.id);
    }
  }

  revalidatePath("/dashboard/communications");
  revalidatePath("/dashboard/whatsapp");
  return summarize(supabase, run);
}

type ClaimedRecipient = {
  id: string;
  member_id: string;
  subscription_id: string | null;
  member_name: string;
  phone_e164: string;
};

/**
 * Claims at most `limit` still-pending recipients of this run.
 *
 * **This cannot be a PostgREST UPDATE with a `limit`** — PostgREST ignores
 * `limit` on an UPDATE (measured on this project; see migration 0063's header
 * and 0072's). The old code did exactly that, so the first poll of a run
 * bigger than one batch flipped EVERY recipient to 'sending' while handing
 * back only `limit` of them: the rest were never sent, never retried, and
 * `summarize` counts them as outstanding, so the run never reached `done` and
 * the client polled a wedged run forever. Migration 0072's function does the
 * limit in SQL with FOR UPDATE SKIP LOCKED, which PostgREST cannot express.
 */
async function claimBatch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  runId: string,
  limit: number,
): Promise<{ claimed: ClaimedRecipient[]; error?: string }> {
  const { data, error } = await supabase.rpc("claim_bulk_communication_recipients", {
    p_run_id: runId,
    p_limit: limit,
  });

  if (!error) return { claimed: (data ?? []) as ClaimedRecipient[] };
  if (!isMissingFunctionError(error)) return { claimed: [], error: error.message };

  // 0072 not applied on this deployment yet. Claim in two steps instead: a
  // SELECT *does* honour `limit`, and the follow-up UPDATE stays guarded on
  // `status = 'pending'`, so a second concurrent poll that picked the same ids
  // updates zero rows and sends nothing rather than double-sending. Racier
  // than SKIP LOCKED (it can come back empty-handed under contention) but
  // never wrong, and still bounded — which the old single-statement claim
  // was not.
  const { data: candidates, error: pickError } = await supabase
    .from("bulk_communication_recipients")
    .select("id")
    .eq("run_id", runId)
    .eq("status", "pending")
    .order("created_at")
    .limit(limit);
  if (pickError) return { claimed: [], error: pickError.message };

  const ids = (candidates ?? []).map((r) => r.id);
  if (ids.length === 0) return { claimed: [] };

  const { data: claimed, error: markError } = await supabase
    .from("bulk_communication_recipients")
    .update({ status: "sending" })
    .in("id", ids)
    .eq("status", "pending")
    .select("id, member_id, subscription_id, member_name, phone_e164");
  if (markError) return { claimed: [], error: markError.message };

  return { claimed: (claimed ?? []) as ClaimedRecipient[] };
}

/** Puts unattempted claimed recipients back to 'pending'. Best-effort: the
 * claim's own stale-claim recovery is the backstop if this fails, so a failure
 * here delays those recipients rather than losing them. */
async function releaseClaims(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;

  const { error } = await supabase.rpc("release_bulk_communication_claims", { p_recipient_ids: ids });
  if (!error) return;
  if (!isMissingFunctionError(error)) {
    console.error("releaseClaims failed:", error.message);
    return;
  }

  // Pre-0072 fallback. `attempted_at is null` is what keeps this from
  // un-sending a recipient whose send landed between the claim and here.
  const { error: updateError } = await supabase
    .from("bulk_communication_recipients")
    .update({ status: "pending" })
    .in("id", ids)
    .eq("status", "sending")
    .is("attempted_at", null);
  if (updateError) console.error("releaseClaims fallback failed:", updateError.message);
}

async function sendOne(
  channel: Channel,
  category: BulkReminderCategory,
  organizationId: string,
  memberId: string,
  phoneE164: string,
  vars: TemplateVars,
): Promise<{ ok: true; messageId?: string } | { ok: false; error: string }> {
  if (channel === "whatsapp") {
    const templateKey: WhatsAppTemplateKey =
      category === "due" ? "membership_due" : category === "expired" ? "membership_expired" : "membership_expiry";
    const variables = templateKey === "membership_due" ? [vars.memberName, vars.gymName] : [vars.memberName, vars.gymName, vars.expiryDate];

    const result = await sendWhatsAppMessage({
      organizationId,
      memberId,
      recipientPhoneE164: phoneE164,
      template: templateKey,
      variables,
      // Only "expiring_soon" (membership_expiry) has a known, approved
      // mapping on MyFitDesk's managed WABA (membership_expiry_reminder —
      // see meta-managed-templates.ts). Ignored entirely when this org's
      // sender resolves to its own connected WABA. "due"/"expired" have no
      // managed-WABA mapping at all yet — a managed send for either is
      // gracefully refused (pending template) rather than guessed at.
      namedVariables:
        templateKey === "membership_expiry"
          ? { name: vars.memberName, plan_name: vars.planName, gym_name: vars.gymName, date: vars.expiryDate, contact_gym_name: vars.gymName }
          : undefined,
      // Was defaulting to "single" (messaging-service.ts's own default) —
      // every bulk-reminder WhatsApp send was silently recorded under the
      // wrong origin, corrupting the origin breakdown the schema was built
      // to support (Message History's trigger-source filter, the Overview
      // tab's monthly stats). Found auditing this feature for the WhatsApp
      // module redesign; SMS sends have no such field to get wrong.
      origin: "bulk",
    });
    return result.ok ? { ok: true, messageId: result.messageId } : { ok: false, error: result.error };
  }

  const templateId = smsTemplateIdFor(category);
  if (!templateId) return { ok: false, error: "SMS isn't configured for this category." };

  const variables: Record<string, string> =
    category === "due"
      ? { name: vars.memberName, gym: vars.gymName }
      : { name: vars.memberName, gym: vars.gymName, date: vars.expiryDate };

  const result = await sendTemplateSms({ mobile: phoneE164, templateId, variables });
  return result;
}

async function summarize(
  supabase: Awaited<ReturnType<typeof createClient>>,
  run: {
    id: string;
    status: "draft" | "scheduled" | "queuing" | "running" | "completed" | "partially_failed" | "failed" | "cancelled";
    total_recipients: number;
    skipped_no_phone_count: number;
  },
): Promise<BulkBatchProgress> {
  const { data: rows } = await supabase.from("bulk_communication_recipients").select("status").eq("run_id", run.id);
  const list = rows ?? [];
  const sent = list.filter((r) => r.status === "sent").length;
  const failed = list.filter((r) => r.status === "failed").length;
  const pending = list.filter((r) => r.status === "pending" || r.status === "sending").length;
  const done = pending === 0;

  if (run.status === "running") {
    await supabase
      .from("bulk_communication_runs")
      .update(
        done
          ? { sent_count: sent, failed_count: failed, status: "completed", completed_at: new Date().toISOString() }
          : { sent_count: sent, failed_count: failed },
      )
      .eq("id", run.id);
  }

  return { done, total: run.total_recipients, sent, failed, pending, skippedNoPhone: run.skipped_no_phone_count };
}

const templatesSchema = z.object({
  due: z.string().trim().max(500, "Keep each message under 500 characters.").optional(),
  expiringSoon: z.string().trim().max(500, "Keep each message under 500 characters.").optional(),
  expired: z.string().trim().max(500, "Keep each message under 500 characters.").optional(),
});

export type SaveTemplatesState = { error: string | null };

/** Owner-editable overrides of the standard message text (req 5). Leaving a
 * field blank reverts that category to the built-in default. */
export async function saveBulkMessageTemplates(
  _prev: SaveTemplatesState,
  formData: FormData,
): Promise<SaveTemplatesState> {
  const parsed = templatesSchema.safeParse({
    due: formData.get("due") ?? undefined,
    expiringSoon: formData.get("expiringSoon") ?? undefined,
    expired: formData.get("expired") ?? undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the templates and try again." };
  }

  const ctx = await getSessionContext();
  const roleError = requireOwner(ctx.role);
  if (roleError) return { error: roleError };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };

  const supabase = await createClient();
  const { error } = await supabase.from("bulk_message_templates").upsert(
    {
      organization_id: ctx.organization.id,
      due_message: parsed.data.due || null,
      expiring_soon_message: parsed.data.expiringSoon || null,
      expired_message: parsed.data.expired || null,
      updated_by: ctx.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id" },
  );

  if (error) return { error: `Couldn't save the message templates: ${error.message}` };

  revalidatePath("/dashboard/communications");
  return { error: null };
}
