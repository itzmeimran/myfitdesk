import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

/** A short, stable prefix for this org's invoice numbers, e.g. "Iron Yard
 * Fitness" -> "IY". Purely cosmetic — uniqueness comes from
 * document_sequences, not from this being collision-free across orgs.
 *
 * Migration 0047's backfill reimplements this in SQL; keep the two in step
 * by hand, same as the rest of this schema's hand-authored artefacts. */
export function deriveInvoicePrefix(organizationName: string): string {
  const letters = organizationName.match(/[A-Za-z0-9]+/g) ?? [];
  const initials = letters.map((word) => word[0]).join("").toUpperCase();
  return (initials || "INV").slice(0, 4);
}

/**
 * Puts a real, gapless invoice number on a payment that has just settled.
 *
 * Allocation and the write that uses the number happen inside ONE database
 * call — `attach_invoice_number` (migration 0047) — because doing them as
 * two statements is what made the sequence gappy (audit finding M-1): the
 * old code allocated first and then wrote, so a failed insert, a guarded
 * update that matched nothing, or a webhook getting there first consumed a
 * number that no document would ever carry.
 *
 * The function is SECURITY DEFINER for a second reason that matters here:
 * since migration 0025 a staff member may INSERT a payment but not UPDATE
 * one, so an "insert, then attach the number" sequence run from a staff
 * session would otherwise be filtered to zero rows — silently, since an
 * RLS-filtered update is not an error — and every staff-recorded cash
 * payment would go out unnumbered.
 *
 * Call it AFTER the payment is `succeeded`. It is idempotent: a payment
 * that already has a number gets that number back, and a payment that is
 * not succeeded gets null rather than burning one.
 *
 * Returns null (never throws) on failure — a payment succeeding must never
 * be blocked by a numbering hiccup, which is the same contract the previous
 * allocator had. On a deployment where 0047 has not been applied yet, that
 * means new payments are briefly left unnumbered; 0047's own backfill picks
 * them up when it runs.
 */
export async function attachInvoiceNumber(
  supabase: SupabaseClient<Database>,
  paymentId: string,
  organizationName: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("attach_invoice_number", {
    p_payment_id: paymentId,
    p_prefix: deriveInvoicePrefix(organizationName),
  });
  if (error) {
    console.error("Failed to attach an invoice number", error.message);
    return null;
  }
  return data;
}
