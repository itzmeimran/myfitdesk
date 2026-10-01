"use server";

import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";

export type BroadcastRunDetail = {
  /** Null for an SMS run — SMS has no per-message delivery record to count. */
  delivery: {
    /** Handed to WhatsApp (includes everything below that went further). */
    sent: number;
    /** Reached the member's phone (includes read). */
    delivered: number;
    read: number;
    failed: number;
    skipped: number;
    /** Still waiting to be sent or retried. */
    waiting: number;
  } | null;
  /** The most common reasons a message failed, most frequent first. */
  failureReasons: { reason: string; count: number }[];
};

const PAGE_SIZE = 1000;
const MAX_ROWS = 10_000;

/**
 * Per-message breakdown of one campaign for the Broadcast Activity detail
 * sheet. The list rows only carry the run's own counters (sent / failed /
 * skipped) because those are what the run table reliably holds; delivered and
 * read only exist on the individual `whatsapp_messages` rows, so they are
 * counted here, on demand, rather than for every row of a list.
 */
export async function getBroadcastRunDetail(
  runId: string,
): Promise<{ ok: true; detail: BroadcastRunDetail } | { ok: false; error: string }> {
  if (!z.string().uuid().safeParse(runId).success) return { ok: false, error: "Invalid broadcast." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { ok: false, error: "Only the gym owner can view broadcast details." };

  const supabase = await createClient();
  const { data: run, error: runError } = await supabase
    .from("bulk_communication_runs")
    .select("id, channel")
    .eq("id", runId)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (runError) return { ok: false, error: `Couldn't load this broadcast: ${runError.message}` };
  if (!run) return { ok: false, error: "This broadcast couldn't be found." };
  if (run.channel !== "whatsapp") return { ok: true, detail: { delivery: null, failureReasons: [] } };

  const tally = { sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, waiting: 0 };
  const reasons = new Map<string, number>();

  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("whatsapp_messages")
      .select("status, error_message")
      .eq("organization_id", ctx.organization.id)
      .eq("bulk_run_id", runId)
      .order("created_at")
      .range(from, from + PAGE_SIZE - 1);
    if (error) return { ok: false, error: `Couldn't load delivery details: ${error.message}` };

    for (const message of data ?? []) {
      switch (message.status) {
        case "read":
          tally.read += 1;
          tally.delivered += 1;
          tally.sent += 1;
          break;
        case "delivered":
          tally.delivered += 1;
          tally.sent += 1;
          break;
        case "sent":
          tally.sent += 1;
          break;
        case "failed": {
          tally.failed += 1;
          const reason = message.error_message?.trim() || "No reason was returned by WhatsApp.";
          reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
          break;
        }
        case "skipped":
          tally.skipped += 1;
          break;
        default:
          tally.waiting += 1;
      }
    }
    if ((data ?? []).length < PAGE_SIZE) break;
  }

  return {
    ok: true,
    detail: {
      delivery: tally,
      failureReasons: [...reasons.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    },
  };
}
