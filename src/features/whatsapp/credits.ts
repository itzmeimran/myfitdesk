import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingColumnError, isMissingFunctionError, isMissingTableError } from "@/core/db/missing-table";
import { scheduleWhatsAppCreditReceipt } from "@/features/whatsapp/credit-receipt";
import { enqueueWhatsAppCreditPurchaseConfirmation } from "@/features/owner-notifications/saas-receipts";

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
  utility: 5,
  marketing: 12,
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

export type WhatsAppCreditRates = Record<WhatsAppMessageCategory, number>;

/** All three category rates in one read — what the Overview tab's pricing
 * copy and the Bulk Messages credits precheck both render, so a rate change
 * in whatsapp_credit_rates shows up everywhere at once instead of needing a
 * matching edit in some component's own hardcoded string (that drift is
 * exactly what this function replaces — see CreditPricing.tsx). */
export async function getWhatsAppCreditRates(supabase: SupabaseClient<Database>): Promise<WhatsAppCreditRates> {
  const { data, error } = await supabase.from("whatsapp_credit_rates").select("category, credits_cost");
  if (error || !data) return { ...DEFAULT_RATES };

  const rates: WhatsAppCreditRates = { ...DEFAULT_RATES };
  for (const row of data) {
    if (row.category === "utility" || row.category === "marketing" || row.category === "authentication") {
      rates[row.category] = row.credits_cost;
    }
  }
  return rates;
}

export type ConsumeCreditsResult =
  | { ok: true; balance: number }
  | { ok: false; error: string; insufficientCredits: boolean; automationDisabled?: boolean };

/**
 * Atomically deducts one message's worth of credits, keyed to that
 * message's row id — a retry with an outstanding debit is a no-op, not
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
 * Terminal failed/skipped messages are refunded atomically by migration
 * 0099's database trigger. Transient retries retain their existing debit;
 * a manual retry after a refund reserves credits again.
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
    if (error.code === "23514" && error.message.includes("WhatsApp automation is off")) {
      return { ok: false, error: "WhatsApp automation is off. Add credits, then turn automation back on.", insufficientCredits: false, automationDisabled: true };
    }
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

/**
 * A direct, no-payment credit grant. As of migration 0065 the underlying RPC
 * is service_role only — the `authenticated` grant that used to back a
 * manual "Add credits" button in Settings was revoked the moment real, paid
 * packages shipped (see that migration's own comment for why leaving it
 * open would have let any owner mint free credits). This function now only
 * has one real caller left: `scripts/test-whatsapp-queue.mjs`, seeding a
 * balance for its consumption tests via a service-role client. Real credit
 * purchases go through `createWhatsAppCreditOrder`/`verifyWhatsAppCreditPayment`
 * (`src/app/dashboard/whatsapp/credit-actions.ts`) and
 * `settleWhatsAppCreditPurchase` below instead.
 */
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

export type WhatsAppCreditPackage = {
  id: string;
  name: string;
  credits: number;
  priceMinor: number;
  currency: string;
};

/** The real, buyable credit packages (migration 0065) — ₹1,000 for 5,000
 * credits, ₹5,000 for 25,000 credits, seeded by the migration itself so
 * pricing lives in the database, not hardcoded in the UI. Degrades to an
 * empty list on a deployment that hasn't applied 0065 yet, same fallback
 * shape as every other "not yet migrated" check in this app — the checkout
 * button simply has nothing to offer rather than crashing Settings. */
export async function listWhatsAppCreditPackages(
  supabase: SupabaseClient<Database>,
): Promise<WhatsAppCreditPackage[]> {
  const { data, error } = await supabase
    .from("whatsapp_credit_packages")
    .select("id, name, credits, price_minor, currency")
    .eq("status", "active")
    .order("sort_order", { ascending: true });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load WhatsApp credit packages: ${error.message}`);
  }
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    credits: row.credits,
    priceMinor: row.price_minor,
    currency: row.currency,
  }));
}

export type WhatsAppCreditTransaction = {
  id: string;
  delta: number;
  reason: "purchase" | "consumption" | "adjustment" | "refund";
  balanceAfter: number;
  createdAt: string;
  /** The rupee amount actually paid, only present for a 'purchase' row
   * that is linked to a real, settled payment — never fabricated for a
   * consumption/adjustment row, which has no money behind it. */
  amountMinor: number | null;
  currency: string | null;
  /** The settled purchase behind a 'purchase' row — what the invoice
   * download is keyed on. Null for every other kind of row. */
  purchaseId: string | null;
};

/** The credit ledger, newest first — what the WhatsApp settings page shows
 * as "Transactions": every balance change with a sign (a purchase or a
 * positive adjustment is money/credits IN, a consumption is credits OUT),
 * and the real amount paid alongside a purchase row. Owner-only underneath
 * (whatsapp_credit_transactions_select_owner) — this is a financial ledger,
 * same visibility rule as every other one in this app. */
export async function listWhatsAppCreditTransactions(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 50,
): Promise<WhatsAppCreditTransaction[]> {
  const { data, error } = await supabase
    .from("whatsapp_credit_transactions")
    .select("id, delta, reason, balance_after, created_at, purchase_id, whatsapp_credit_purchases(amount_minor, currency)")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error) || isMissingColumnError(error)) return [];
    throw new Error(`Failed to load WhatsApp credit transactions: ${error.message}`);
  }

  return (data ?? []).map((row) => {
    const purchase = Array.isArray(row.whatsapp_credit_purchases)
      ? row.whatsapp_credit_purchases[0]
      : row.whatsapp_credit_purchases;
    return {
      id: row.id,
      delta: row.delta,
      reason: row.reason,
      balanceAfter: row.balance_after,
      createdAt: row.created_at,
      amountMinor: purchase?.amount_minor ?? null,
      currency: purchase?.currency ?? null,
      purchaseId: row.reason === "purchase" ? row.purchase_id : null,
    };
  });
}

export type SettleWhatsAppCreditPurchaseResult =
  | { outcome: "settled"; balance: number; credits: number }
  | { outcome: "already_settled" }
  | { outcome: "not_found" };

/**
 * "A verified Razorpay payment for WhatsApp credits landed" — shared by the
 * checkout-verify action and the billing webhook, for the same reason
 * settlePlatformPayment/settleGatewayPayment are shared: both can fire for
 * one purchase, and crediting twice is the expensive mistake. The actual
 * idempotency and the write itself both live in the
 * settle_whatsapp_credit_purchase Postgres function (migration 0065) — this
 * is a thin wrapper that calls it and turns its one 'not_updated' outcome
 * into the "not found" vs. "already settled" distinction the caller needs
 * by re-reading the row, exactly like settlePlatformPayment does.
 *
 * Must be called with the SERVICE client: whatsapp_credit_purchases has no
 * insert/update policy at all, and the underlying function is service_role
 * only — precisely so a gym cannot settle its own purchase by calling
 * PostgREST with its own token.
 */
export async function settleWhatsAppCreditPurchase(
  supabase: SupabaseClient<Database>,
  input: {
    purchaseId: string;
    providerPaymentId: string | null;
    providerMetadata: Record<string, unknown> | null;
  },
): Promise<SettleWhatsAppCreditPurchaseResult> {
  const { data, error } = await supabase.rpc("settle_whatsapp_credit_purchase", {
    p_purchase_id: input.purchaseId,
    p_provider_payment_id: input.providerPaymentId,
    p_provider_metadata: input.providerMetadata,
  });

  if (error) {
    throw new Error(`Failed to settle WhatsApp credit purchase: ${error.message}`);
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || row.outcome !== "settled") {
    const { data: existing } = await supabase
      .from("whatsapp_credit_purchases")
      .select("status")
      .eq("id", input.purchaseId)
      .maybeSingle();
    if (existing?.status === "succeeded") {
      // Replays may repair a transient outbox failure, while the receipt and
      // owner-message claims keep both effects at-most-once.
      await scheduleWhatsAppCreditReceipt(supabase, input.purchaseId, null);
      await enqueueWhatsAppCreditPurchaseConfirmation(supabase, input.purchaseId);
      return { outcome: "already_settled" };
    }
    return existing ? { outcome: "already_settled" } : { outcome: "not_found" };
  }

  // Email the owner their receipt, with the invoice attached. Scheduled for
  // after the response, claimed at-most-once, and it never throws — see
  // credit-receipt.ts.
  await scheduleWhatsAppCreditReceipt(supabase, input.purchaseId, row.balance ?? null);
  await enqueueWhatsAppCreditPurchaseConfirmation(supabase, input.purchaseId);

  return { outcome: "settled", balance: row.balance ?? 0, credits: row.credits ?? 0 };
}
