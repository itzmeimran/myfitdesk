import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";

/** A short, stable prefix for this org's invoice numbers, e.g. "Iron Yard
 * Fitness" -> "IY". Purely cosmetic — uniqueness comes from
 * document_sequences, not from this being collision-free across orgs. */
export function deriveInvoicePrefix(organizationName: string): string {
  const letters = organizationName.match(/[A-Za-z0-9]+/g) ?? [];
  const initials = letters.map((word) => word[0]).join("").toUpperCase();
  return (initials || "INV").slice(0, 4);
}

/** Allocates the next real, gapless invoice number for this org/branch via
 * next_invoice_number() (migration 0009) — a row-locked increment inside
 * this call, not a client-side guess. Called whenever a payment transitions
 * to `succeeded`, whichever path gets it there (immediate cash/card,
 * manual owner UPI confirmation, or a payment-gateway webhook). Returns
 * null (never throws) on failure — a payment succeeding must never be
 * blocked by an invoice-numbering hiccup; the row is simply left without
 * one rather than the whole confirmation failing. */
export async function allocateInvoiceNumber(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  organizationName: string,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("next_invoice_number", {
    p_organization_id: organizationId,
    p_branch_id: branchId,
    p_prefix: deriveInvoicePrefix(organizationName),
  });
  if (error) {
    console.error("Failed to allocate invoice number", error.message);
    return null;
  }
  return data;
}
