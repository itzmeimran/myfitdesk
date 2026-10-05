import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { WhatsAppCreditTransaction } from "./credits";
import { MAX_WHATSAPP_HISTORY_PAGE_SIZE } from "@/features/preferences/whatsapp-page-size";

type CreditHistoryFilters = {
  record: "credits" | "purchases";
  fromInstant?: string;
  toInstant?: string;
};

export type CreditHistoryTransaction = WhatsAppCreditTransaction & {
  refundedAt: string | null;
  originalDebitAt: string | null;
};

export type CreditTransactionPage = {
  transactions: CreditHistoryTransaction[];
  total: number;
  page: number;
  pageSize: number;
};

export type CreditUsageSummary = { used: number; refunded: number; netUsed: number };

/** Signed-in owner client and org scope apply to the count as well as rows. */
export async function listCreditTransactionPage(
  client: SupabaseClient<Database>, organizationId: string, filters: CreditHistoryFilters, page = 1, pageSize = 25,
): Promise<CreditTransactionPage> {
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  const safeSize = Number.isFinite(pageSize) ? Math.max(1, Math.min(MAX_WHATSAPP_HISTORY_PAGE_SIZE, Math.floor(pageSize))) : 25;
  let query = client.from("whatsapp_credit_transactions")
    .select("id, delta, reason, balance_after, created_at, refunded_transaction_id, purchase_id, whatsapp_credit_purchases(amount_minor, currency)", { count: "exact" })
    .eq("organization_id", organizationId);
  if (filters.record === "purchases") query = query.eq("reason", "purchase");
  if (filters.fromInstant) query = query.gte("created_at", filters.fromInstant);
  if (filters.toInstant) query = query.lt("created_at", filters.toInstant);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
    .range((safePage - 1) * safeSize, safePage * safeSize - 1);
  if (error) throw new Error(`Failed to load WhatsApp credit history: ${error.message}`);
  const total = count ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / safeSize));
  if (safePage > lastPage) return listCreditTransactionPage(client, organizationId, filters, lastPage, safeSize);
  // Refunds can arrive outside the selected dates. Follow the exact debit,
  // not the message's current status, because a retry can have its own debit.
  const debitIds = (data ?? []).filter((row) => row.reason === "consumption").map((row) => row.id);
  const originalIds = (data ?? []).map((row) => row.refunded_transaction_id).filter((id): id is string => Boolean(id));
  const [refunds, originals] = await Promise.all([
    debitIds.length ? client.from("whatsapp_credit_transactions").select("refunded_transaction_id, created_at")
      .eq("organization_id", organizationId).eq("reason", "refund").in("refunded_transaction_id", debitIds) : null,
    originalIds.length ? client.from("whatsapp_credit_transactions").select("id, created_at")
      .eq("organization_id", organizationId).in("id", originalIds) : null,
  ]);
  if (refunds?.error || originals?.error) throw new Error("Failed to load WhatsApp credit refund details.");
  const refundedAt = new Map((refunds?.data ?? []).map((row) => [row.refunded_transaction_id, row.created_at]));
  const originalDebitAt = new Map((originals?.data ?? []).map((row) => [row.id, row.created_at]));
  return {
    total, page: safePage, pageSize: safeSize,
    transactions: (data ?? []).map((row) => {
      const purchase = Array.isArray(row.whatsapp_credit_purchases) ? row.whatsapp_credit_purchases[0] : row.whatsapp_credit_purchases;
      return { id: row.id, delta: row.delta, reason: row.reason, balanceAfter: row.balance_after,
        createdAt: row.created_at, amountMinor: purchase?.amount_minor ?? null, currency: purchase?.currency ?? null,
        purchaseId: row.reason === "purchase" ? row.purchase_id : null,
        refundedAt: refundedAt.get(row.id) ?? null, originalDebitAt: originalDebitAt.get(row.refunded_transaction_id ?? "") ?? null };
    }),
  };
}

/** Read every delta in the period, independently of the displayed page.
 * Small batches avoid the Data API row cap without loading message payloads. */
export async function getCreditUsageSummary(
  client: SupabaseClient<Database>, organizationId: string, fromInstant: string, toInstant: string,
): Promise<CreditUsageSummary> {
  let used = 0;
  let refunded = 0;
  let offset = 0;
  const batchSize = 1000;
  while (true) {
    const { data, error, count } = await client.from("whatsapp_credit_transactions")
      .select("delta, reason", { count: "exact" }).eq("organization_id", organizationId)
      .in("reason", ["consumption", "refund"]).gte("created_at", fromInstant).lt("created_at", toInstant)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + batchSize - 1);
    if (error) throw new Error(`Failed to load WhatsApp credit usage: ${error.message}`);
    for (const row of data ?? []) {
      if (row.reason === "consumption") used -= row.delta;
      else if (row.reason === "refund") refunded += row.delta;
    }
    offset += data?.length ?? 0;
    if (!data?.length || offset >= (count ?? offset)) break;
  }
  return { used, refunded, netUsed: used - refunded };
}
