import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { WHATSAPP_TEMPLATES, resolveTemplateVariables, type WhatsAppTemplateKey } from "@/features/whatsapp/templates";
import { MetaGraphError, sendTemplateMessage } from "@/features/whatsapp/server/graph-client";
import { resolveSendCredentials } from "@/features/whatsapp/server/token";
import { loadWhatsAppSecret } from "@/features/whatsapp/server/secrets";
import { describeMetaError } from "@/features/whatsapp/errors";
import { consumeWhatsAppCredits, getWhatsAppCreditRate, type WhatsAppMessageCategory } from "@/features/whatsapp/credits";
import { checkRateLimit } from "@/core/rate-limit";
import { isMissingFunctionError } from "@/core/db/missing-table";

/**
 * The retryable half of WhatsApp sending — used only by the automated
 * expiry-reminder cron (src/app/api/cron/whatsapp-reminders,
 * src/app/api/cron/whatsapp-queue). Every function here takes an explicit
 * Supabase client rather than resolving one itself, so it works identically
 * whether the caller holds a service-role client (no signed-in user, the
 * cron's own situation) or an RLS-scoped one (a future admin "retry now"
 * button) — this module lives inside features/** and therefore cannot
 * import the service client itself (see eslint.config.mjs), so dependency
 * injection is the only option, not just a style choice.
 *
 * sendWhatsAppMessage (messaging-service.ts) stays the synchronous,
 * non-retrying "send now" path for single/bulk sends — this module doesn't
 * replace it, it adds the queue lifecycle (queued → processing →
 * sent/failed, with backoff) on top of the same callMeta/credits core.
 */

type Client = SupabaseClient<Database>;

export type QueuedMessageRow = {
  id: string;
  organization_id: string;
  member_id: string | null;
  phone_number_e164: string;
  template_name: string | null;
  category: "utility" | "marketing" | "authentication";
  attempts: number;
  max_attempts: number;
  payload: Record<string, unknown> | null;
};

/**
 * Claims up to `batchSize` currently-due rows for processing, via the
 * claim_whatsapp_queue_batch RPC (migration 0063).
 *
 * This was previously an UPDATE ... .eq("status","queued") ... .limit(n)
 * issued straight through PostgREST. It did not work: **PostgREST ignores
 * `limit` on an UPDATE** — measured against this project's own API, a claim
 * asking for 2 of 5 queued rows updated and returned all 5, with and
 * without an accompanying `order`. Every "bounded batch" therefore claimed
 * the whole backlog in one statement, which made batchSize and maxBatches
 * decorative and meant a single timed-out invocation stranded every queued
 * message in 'processing' with nothing to recover it.
 *
 * The RPC uses FOR UPDATE SKIP LOCKED, which cannot be expressed through
 * PostgREST at all: it enforces the limit, lets two concurrent workers
 * claim disjoint sets without blocking each other, and folds in recovery of
 * rows abandoned in 'processing' by an earlier crashed run.
 */
export async function claimWhatsAppQueueBatch(supabase: Client, batchSize: number): Promise<QueuedMessageRow[]> {
  const { data, error } = await supabase.rpc("claim_whatsapp_queue_batch", { p_batch_size: batchSize });

  if (error) {
    // A deployment that hasn't applied 0063 yet has no queue worker rather
    // than a silently unbounded one — the old path is not a safe fallback.
    if (isMissingFunctionError(error)) {
      throw new Error(
        "The WhatsApp queue worker needs migration 0063 (claim_whatsapp_queue_batch) applied before it can run.",
      );
    }
    throw new Error(`Couldn't claim WhatsApp queue rows: ${error.message}`);
  }
  return (data ?? []) as QueuedMessageRow[];
}

/**
 * Exponential backoff, capped at 30 minutes: 1m, 2m, 4m, 8m, 16m, 30m, 30m…
 * `attempt` is the attempt number that just failed (1-indexed) — the delay
 * is before the *next* attempt.
 */
export function computeBackoffMs(attempt: number): number {
  const CAP_MS = 30 * 60 * 1000;
  const BASE_MS = 60 * 1000;
  return Math.min(CAP_MS, BASE_MS * 2 ** Math.max(0, attempt - 1));
}

/**
 * Whether a Meta error code represents a transient condition worth
 * retrying (rate limiting, a temporary outage) versus a permanent one that
 * will never succeed on retry (bad template, bad recipient, revoked auth,
 * disconnected account). Codes per Meta's WhatsApp Cloud API error
 * reference — same source describeMetaError already uses.
 */
export function isTransientMetaError(code: number | undefined): boolean {
  if (code === undefined) return true; // network/timeout errors carry no Meta code — assume transient
  return code === 4 || code === 80007 || code === 1 || code === 2;
}

export type DispatchOutcome =
  | { outcome: "sent"; messageId: string }
  | { outcome: "retrying"; nextAttemptAt: string }
  | { outcome: "failed"; error: string }
  | { outcome: "rate_limited" };

/**
 * Resolves one claimed queue row: checks the connection is still active,
 * verifies/consumes credits (only on the row's first attempt — a retry's
 * credit was already spent, see credits.ts), calls Meta, and updates the
 * row to its next state. Never throws — every failure path is recorded on
 * the row and returned, so a caller looping over a batch can't have one bad
 * row take down the rest.
 */
export async function dispatchQueuedWhatsAppMessage(supabase: Client, row: QueuedMessageRow): Promise<DispatchOutcome> {
  const attemptNumber = row.attempts + 1;
  const nowIso = new Date().toISOString();

  // Same 30/minute-per-org budget sendWhatsAppMessage enforces for a "send
  // now" call — a large backlog draining through the queue must not exceed
  // it either. Hitting the limit costs nothing: the row goes straight back
  // to 'queued' with no attempt recorded, so the next batch (this run or
  // the next) picks it back up exactly as it was.
  if (!(await checkRateLimit(`whatsapp:send:${row.organization_id}`, 30, 60 * 1000))) {
    await supabase.from("whatsapp_messages").update({ status: "queued" }).eq("id", row.id);
    return { outcome: "rate_limited" };
  }

  const fail = async (error: string, errorCode: string | null = null): Promise<DispatchOutcome> => {
    await supabase
      .from("whatsapp_messages")
      .update({ status: "failed", failed_at: nowIso, attempts: attemptNumber, error_code: errorCode, error_message: error })
      .eq("id", row.id);
    return { outcome: "failed", error };
  };

  const retry = async (error: string, errorCode: string | null): Promise<DispatchOutcome> => {
    const nextAttemptAt = new Date(Date.now() + computeBackoffMs(attemptNumber)).toISOString();
    await supabase
      .from("whatsapp_messages")
      .update({ status: "queued", attempts: attemptNumber, next_attempt_at: nextAttemptAt, error_code: errorCode, error_message: error })
      .eq("id", row.id);
    return { outcome: "retrying", nextAttemptAt };
  };

  const { data: integration, error: integrationError } = await supabase
    .from("whatsapp_integrations")
    .select("status, phone_number_id")
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (integrationError) return fail(`Couldn't load the WhatsApp connection: ${integrationError.message}`);
  if (!integration || integration.status !== "connected" || !integration.phone_number_id) {
    return fail("WhatsApp isn't connected for this gym anymore.");
  }

  const templateKey = (Object.keys(WHATSAPP_TEMPLATES) as WhatsAppTemplateKey[]).find(
    (key) => WHATSAPP_TEMPLATES[key].name === row.template_name,
  );
  if (!templateKey) return fail(`Unknown WhatsApp template "${row.template_name}".`);

  const rawVariables = row.payload && Array.isArray((row.payload as { variables?: unknown }).variables)
    ? ((row.payload as { variables: unknown[] }).variables as string[])
    : [];
  let variables: string[];
  try {
    variables = resolveTemplateVariables(templateKey, rawVariables);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Invalid template variables.");
  }

  // Credits are spent once, on the first attempt only — a retry reuses the
  // same message id, so consumeWhatsAppCredits' own idempotency (keyed on
  // message_id) would no-op anyway, but skipping the call entirely on a
  // retry avoids an extra round trip for the common case.
  if (row.attempts === 0) {
    const credit = await consumeWhatsAppCredits(supabase, row.organization_id, row.id, row.category);
    if (!credit.ok) return fail(credit.error);
  }

  const templateDef = WHATSAPP_TEMPLATES[templateKey];
  try {
    const secret = await loadWhatsAppSecret(supabase, row.organization_id);
    const { accessToken } = await resolveSendCredentials(secret);
    const result = await sendTemplateMessage({
      phoneNumberId: integration.phone_number_id,
      accessToken,
      to: row.phone_number_e164,
      templateName: templateDef.name,
      languageCode: templateDef.language,
      bodyParameters: variables,
    });

    const rate = await getWhatsAppCreditRate(supabase, row.category);
    await supabase
      .from("whatsapp_messages")
      .update({
        status: "sent",
        meta_message_id: result.metaMessageId,
        sent_at: nowIso,
        attempts: attemptNumber,
        credits_used: rate,
        next_attempt_at: null,
      })
      .eq("id", row.id);

    return { outcome: "sent", messageId: result.metaMessageId };
  } catch (err) {
    const code = err instanceof MetaGraphError ? err.code : undefined;
    const message = err instanceof MetaGraphError ? describeMetaError(code, err.message) : "Couldn't send this WhatsApp message.";
    const codeStr = code !== undefined ? String(code) : null;

    if (attemptNumber < row.max_attempts && isTransientMetaError(code)) {
      return retry(message, codeStr);
    }
    return fail(message, codeStr);
  }
}

export type DrainQueueSummary = {
  sent: number;
  retrying: number;
  failed: number;
  rateLimited: number;
  batches: number;
};

/**
 * Processes the queue in bounded batches until either it's empty or the
 * caller's limits are hit — never one giant sequential loop over every
 * queued row in a single unbounded pass (spec requirement 5: "do not assume
 * N messages means N simultaneous requests", and "do not try to send
 * thousands of messages sequentially inside one long-running request").
 * `maxBatches` is the hard stop that keeps one cron invocation's total work
 * — and therefore its running time — bounded regardless of backlog size;
 * anything left over stays 'queued' for the next invocation (this endpoint
 * can be re-triggered directly, see src/app/api/cron/whatsapp-queue).
 */
export async function drainWhatsAppQueue(
  supabase: Client,
  options: { batchSize: number; maxBatches: number },
): Promise<DrainQueueSummary> {
  const summary: DrainQueueSummary = { sent: 0, retrying: 0, failed: 0, rateLimited: 0, batches: 0 };

  for (let i = 0; i < options.maxBatches; i += 1) {
    const batch = await claimWhatsAppQueueBatch(supabase, options.batchSize);
    if (batch.length === 0) break;
    summary.batches += 1;

    let rateLimitedInBatch = 0;
    for (const row of batch) {
      const outcome = await dispatchQueuedWhatsAppMessage(supabase, row);
      if (outcome.outcome === "sent") summary.sent += 1;
      else if (outcome.outcome === "retrying") summary.retrying += 1;
      else if (outcome.outcome === "rate_limited") {
        summary.rateLimited += 1;
        rateLimitedInBatch += 1;
      } else summary.failed += 1;
    }

    // A batch that hit the rate limit on every row means this org's send
    // budget for the current window is exhausted — further batches would
    // just spin without making progress, so stop rather than burn the
    // remaining maxBatches for nothing.
    if (rateLimitedInBatch === batch.length) break;
  }

  return summary;
}

export type EnqueueReminderInput = {
  organizationId: string;
  memberId: string;
  phoneNumberE164: string;
  category?: WhatsAppMessageCategory;
  reminderDueDate: string;
  variables: string[];
};

export type EnqueueOutcome = "queued" | "duplicate";

/**
 * Claims the dedupe key for one automated expiry reminder and queues it.
 * The unique index whatsapp_messages_reminder_dedupe_uq (migration 0062) —
 * `(organization_id, member_id, template_name, reminder_due_date) where
 * origin='cron_reminder'` — is the actual guarantee: a second attempt at
 * the same member/expiry-date/template hits 23505 and this returns
 * 'duplicate' rather than inserting a second row, whether that second
 * attempt comes from a duplicate cron run, an overlapping invocation, or a
 * catch-up window re-scanning a date already handled.
 */
export async function enqueueWhatsAppReminder(
  supabase: Client,
  input: EnqueueReminderInput,
): Promise<EnqueueOutcome | { error: string }> {
  const templateDef = WHATSAPP_TEMPLATES.membership_expiry;
  const { error } = await supabase.from("whatsapp_messages").insert({
    organization_id: input.organizationId,
    member_id: input.memberId,
    phone_number_e164: input.phoneNumberE164,
    template_name: templateDef.name,
    message_type: "template",
    status: "queued",
    category: input.category ?? "utility",
    origin: "cron_reminder",
    reminder_due_date: input.reminderDueDate,
    payload: { variables: input.variables },
    max_attempts: 5,
  });

  if (!error) return "queued";
  if (error.code === "23505") return "duplicate";
  return { error: error.message };
}
