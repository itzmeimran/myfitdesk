import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { isMissingTableError } from "@/core/db/missing-table";
import { resolveBillingAccess, type BillingAccess, type SubscriptionRow } from "@/features/billing/access";

export type PlatformPackage = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  priceMinor: number;
  currency: string;
  billingPeriod: "monthly" | "yearly";
  durationDays: number;
  maxBranches: number | null;
  maxMembers: number | null;
  maxStaff: number | null;
  features: string[];
};

export type OrganizationSubscription = {
  packageId: string | null;
  packageName: string | null;
  status: "trialing" | "active" | "cancelled";
  currentPeriodEnd: string;
  graceDays: number;
  autoRenew: boolean;
  access: BillingAccess;
};

export type PlatformPaymentEntry = {
  id: string;
  amountMinor: number;
  currency: string;
  status: "created" | "succeeded" | "failed" | "refunded";
  packageName: string | null;
  invoiceNumber: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string | null;
  createdAt: string;
};

/** The package catalogue an owner can buy from. Archived tiers are excluded
 * here (they are still readable by id, so a subscription sitting on one can
 * still show its name — see getOrganizationSubscription). */
export async function listActivePackages(
  supabase: SupabaseClient<Database>,
): Promise<PlatformPackage[]> {
  const { data, error } = await supabase
    .from("platform_packages")
    .select(
      "id, code, name, description, price_minor, currency, billing_period, duration_days, max_branches, max_members, max_staff, features",
    )
    .eq("status", "active")
    .order("sort_order", { ascending: true })
    .order("price_minor", { ascending: true });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load packages: ${error.message}`);
  }

  return (data ?? []).map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    priceMinor: p.price_minor,
    currency: p.currency,
    billingPeriod: p.billing_period,
    durationDays: p.duration_days,
    maxBranches: p.max_branches,
    maxMembers: p.max_members,
    maxStaff: p.max_staff,
    features: p.features ?? [],
  }));
}

/**
 * This organization's subscription, with today's access already resolved.
 *
 * Returns null only when the table itself is missing (migration 0028 not
 * applied) — and callers must read that as "billing isn't set up here", not
 * as "this gym has expired". `resolveBillingAccess(null)` degrades open for
 * exactly the same reason.
 */
export async function getOrganizationSubscription(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<OrganizationSubscription | null> {
  const { data, error } = await supabase
    .from("organization_subscriptions")
    .select(
      "package_id, status, current_period_end, grace_days, auto_renew, platform_packages(name)",
    )
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return null;
    throw new Error(`Failed to load the subscription: ${error.message}`);
  }
  if (!data) return null;

  const row = data as typeof data & { platform_packages: { name: string } | null };
  const subscription: SubscriptionRow = {
    status: row.status,
    current_period_end: row.current_period_end,
    grace_days: row.grace_days,
  };

  return {
    packageId: row.package_id,
    packageName: row.platform_packages?.name ?? null,
    status: row.status,
    currentPeriodEnd: row.current_period_end,
    graceDays: row.grace_days,
    autoRenew: row.auto_renew,
    access: resolveBillingAccess(subscription),
  };
}

/** Billing history — owner-only by RLS (`platform_payments_select`). */
export async function listPlatformPayments(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  limit = 20,
): Promise<PlatformPaymentEntry[]> {
  const { data, error } = await supabase
    .from("platform_payments")
    .select(
      "id, amount_minor, currency, status, invoice_number, period_start, period_end, paid_at, created_at, platform_packages(name)",
    )
    .eq("organization_id", organizationId)
    // A `created` row is an abandoned checkout — real history is what was
    // actually paid or actually failed.
    .neq("status", "created")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load billing history: ${error.message}`);
  }

  return (data ?? []).map((p) => {
    const row = p as typeof p & { platform_packages: { name: string } | null };
    return {
      id: row.id,
      amountMinor: row.amount_minor,
      currency: row.currency,
      status: row.status,
      packageName: row.platform_packages?.name ?? null,
      invoiceNumber: row.invoice_number,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      paidAt: row.paid_at,
      createdAt: row.created_at,
    };
  });
}
