"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { checkRateLimit } from "@/core/rate-limit";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import type { BulkReminderCategory } from "@/core/membership/status";
import { smsTemplateIdFor } from "@/core/sms/config";
import { sendTemplateSms } from "@/core/sms/msg91";
import { sendWhatsAppMessage } from "@/features/whatsapp/messaging-service";
import type { WhatsAppTemplateKey } from "@/features/whatsapp/templates";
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
  const eligible = candidates.filter((c): c is BulkCandidate & { phone: string } => Boolean(c.phone));
  const skippedNoPhone = candidates.length - eligible.length;

  if (eligible.length === 0) {
    return {
      ok: false,
      error:
        candidates.length === 0
          ? `No ${BULK_CATEGORY_LABELS[category].toLowerCase()} right now.`
          : `Every member in ${BULK_CATEGORY_LABELS[category].toLowerCase()} is missing a mobile number.`,
    };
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
      message_template: templates[category],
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

  const { error: recipientsError } = await supabase.from("bulk_communication_recipients").insert(recipientRows);
  if (recipientsError) {
    // Don't leave an empty, permanently-'running' row sitting under the
    // unique index and blocking every future attempt at this category.
    await supabase.from("bulk_communication_runs").delete().eq("id", run.id);
    return { ok: false, error: `Couldn't queue recipients: ${recipientsError.message}` };
  }

  revalidatePath("/dashboard/communications");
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
 * Processes one small chunk of a run's still-pending recipients and reports
 * progress. Not a background job — this app has no queue/worker
 * infrastructure (see CLAUDE.md) — instead the client polls this
 * repeatedly (see BulkSendPanel) until `done`, which is what keeps a run of
 * any size from ever risking a single request timing out and also gives
 * req 6's "show sending progress" its data.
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

  if (run.status !== "running") {
    return summarize(supabase, run);
  }

  const { data: claimed, error: claimError } = await supabase
    .from("bulk_communication_recipients")
    .update({ status: "sending" })
    .eq("run_id", run.id)
    .eq("status", "pending")
    .select("id, member_id, subscription_id, member_name, phone_e164")
    .limit(BATCH_SIZE[run.channel]);
  if (claimError) return { error: claimError.message };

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

    for (const recipient of claimed) {
      const allowed = await checkRateLimit(`bulk-comm:send:${run.channel}:${run.organization_id}`, budget.limit, budget.windowMs);
      if (!allowed) {
        // Back off rather than burn this attempt as a failure — leave it
        // claimable again so the next poll (a few seconds later) resumes it.
        await supabase.from("bulk_communication_recipients").update({ status: "pending" }).eq("id", recipient.id);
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
  return summarize(supabase, run);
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
    status: "running" | "completed" | "failed";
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
