import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";

export type WhatsAppMessageCategory = "utility" | "marketing" | "authentication";

export type WhatsAppCreditSummary = {
  balance: number;
  purchasedTotal: number;
  usedTotal: number;
};

const EMPTY_SUMMARY: WhatsAppCreditSummary = { balance: 0, purchasedTotal: 0, usedTotal: 0 };

/** Migration 0062 may not be applied yet on this deployment — degrade to a
 * zero balance rather than crashing Settings, same fallback shape as every
 * other "not yet migrated" check in this app. */
export async function getWhatsAppCreditSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<WhatsAppCreditSummary> {
  const { data, error } = await supabase
    .from("whatsapp_credit_balances")
    .select("balance, purchased_total, used_total")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return EMPTY_SUMMARY;
    throw new Error(`Failed to load WhatsApp credit balance: ${error.message}`);
  }
  if (!data) return EMPTY_SUMMARY;
  return { balance: data.balance, purchasedTotal: data.purchased_total, usedTotal: data.used_total };
}

const DEFAULT_RATES: Record<WhatsAppMessageCategory, number> = {
  utility: 1,
  marketing: 3,
  authentication: 1,
};

/** The credits one message of this category costs. Falls back to the
 * built-in default (never blocks a send just because the rates table is
 * unreachable or not yet migrated) — the rates table is a pricing
 * convenience, not the source of the sufficiency check's correctness. */
export async function getWhatsAppCreditRate(
  supabase: SupabaseClient<Database>,
  category: WhatsAppMessageCategory,
): Promise<number> {
  const { data, error } = await supabase
    .from("whatsapp_credit_rates")
    .select("credits_cost")
    .eq("category", category)
    .maybeSingle();
  if (error || !data) return DEFAULT_RATES[category];
  return data.credits_cost;
}

export type ConsumeCreditsResult =
  | { ok: true; balance: number }
  | { ok: false; error: string; insufficientCredits: boolean };

/**
 * Atomically deducts one message's worth of credits, keyed to that
 * message's row id — a retry of the same message (same id) is a no-op, not
 * a second deduction (spec requirement 9's "do not deduct credits multiple
 * times if a request is retried", and the race-condition requirement: the
 * balance row is locked for the duration of this call inside
 * consume_whatsapp_credits, so two concurrent sends for the same org can
 * never both read a stale balance and both succeed).
 *
 * Degrades open when migration 0062 hasn't been applied yet (the function
 * doesn't exist): sending must not become impossible on a deployment that
 * hasn't run the migration, so this is treated the same as "credits not
 * enforced on this deployment" rather than a hard failure.
 *
 * Deliberately no refund path: a credit is spent once, on the first attempt
 * for a given message id, regardless of whether Meta's call itself then
 * succeeds or fails. Refunding a failed send would need its own idempotent,
 * race-safe ledger entry for the same reasons consumption does — real
 * complexity for a case the spec doesn't ask for — so this app accepts the
 * simpler, honest rule: a send attempt costs a credit.
 */
export async function consumeWhatsAppCredits(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  messageId: string,
  category: WhatsAppMessageCategory,
): Promise<ConsumeCreditsResult> {
  const { data, error } = await supabase.rpc("consume_whatsapp_credits", {
    p_organization_id: organizationId,
    p_message_id: messageId,
    p_category: category,
  });

  if (error) {
    if (isMissingFunctionError(error)) return { ok: true, balance: 0 };
    if (error.message.includes("Insufficient WhatsApp credits")) {
      return {
        ok: false,
        error: "Not enough WhatsApp credits. Add credits in Settings → WhatsApp.",
        insufficientCredits: true,
      };
    }
    return { ok: false, error: `Couldn't verify WhatsApp credits: ${error.message}`, insufficientCredits: false };
  }

  return { ok: true, balance: typeof data === "number" ? data : 0 };
}

export type PurchaseCreditsResult = { ok: true; balance: number } | { ok: false; error: string };

/** Owner-only (enforced inside purchase_whatsapp_credits itself, since it's
 * SECURITY DEFINER and bypasses RLS). See the WhatsApp settings page for
 * why this is a manual top-up rather than a real checkout: there is no
 * pricing/payment decision behind it yet, and this app's own rule is that a
 * screen never shows a capability that doesn't actually exist. */
export async function addWhatsAppCredits(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  amount: number,
): Promise<PurchaseCreditsResult> {
  const { data, error } = await supabase.rpc("purchase_whatsapp_credits", {
    p_organization_id: organizationId,
    p_amount: amount,
  });
  if (error) {
    if (isMissingFunctionError(error)) {
      return { ok: false, error: "WhatsApp credits aren't set up on this deployment yet." };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true, balance: typeof data === "number" ? data : amount };
}
