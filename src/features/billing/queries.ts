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
 * still show its name — see getOrganizationSubscription).
 *
 * `.is("plan_id", null)` scopes this to legacy rows only — AdminMyFitdesk's
 * newer dynamic Plans system (migration 1008) adds plan_id-owned rows to
 * this same table, read separately by listActivePlans() below. Without this
 * filter a dynamic cycle would silently leak into the legacy picker
 * regardless of the platform_billing_settings switch. */
export async function listActivePackages(
  supabase: SupabaseClient<Database>,
): Promise<PlatformPackage[]> {
  const { data, error } = await supabase
    .from("platform_packages")
    .select(
      "id, code, name, description, price_minor, currency, billing_period, duration_days, max_branches, max_members, max_staff, features",
    )
    .eq("status", "active")
    .is("plan_id", null)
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

// ═══════════════════════════════════════════════════════════════════════
// Dynamic Plans (AdminMyFitdesk migration 1008) — additive, alongside
// everything above. Gated behind platform_billing_settings.billing_model:
// the legacy reads above are never modified by any of this, only scoped
// (see listActivePackages's plan_id filter) so the two systems can't mix.
// ═══════════════════════════════════════════════════════════════════════

/** Which catalogue buyers currently see — a single admin-controlled switch,
 * platform-wide. Defaults to "legacy" on any read failure or a database
 * that predates migration 1008, matching this app's own "never fail closed
 * on a transient billing read" philosophy (see resolveBillingAccess). */
export async function getBillingModel(supabase: SupabaseClient<Database>): Promise<"legacy" | "dynamic"> {
  const { data, error } = await supabase
    .from("platform_billing_settings")
    .select("billing_model")
    .eq("id", true)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return "legacy";
    throw new Error(`Failed to load billing settings: ${error.message}`);
  }
  return data?.billing_model === "dynamic" ? "dynamic" : "legacy";
}

export type PlanCycle = {
  id: string;
  billingPeriod: string;
  priceMinor: number;
  currency: string;
  durationDays: number;
  maxBranches: number | null;
  maxMembers: number | null;
  maxStaff: number | null;
  offer: {
    discountType: "percent" | "fixed";
    discountValue: number;
    effectivePriceMinor: number;
  } | null;
};

export type PlanWithCycles = {
  id: string;
  name: string;
  description: string | null;
  features: string[];
  cycles: PlanCycle[];
};

type PlanRow = {
  id: string;
  name: string;
  description: string | null;
  sort_order: number;
  platform_packages: {
    id: string;
    billing_period: string;
    price_minor: number;
    currency: string;
    duration_days: number;
    max_branches: number | null;
    max_members: number | null;
    max_staff: number | null;
    status: "active" | "archived";
    is_purchasable: boolean;
    sort_order: number;
  }[];
  plan_features: {
    id: string;
    name: string;
    is_enabled: boolean;
    sort_order: number;
  }[];
};

/**
 * The dynamic-plan catalogue an owner can buy from — one card per plan,
 * each with every currently purchasable billing cycle and its effective
 * price. Archived/non-purchasable plans and cycles are excluded here (same
 * "still readable by id" caveat as listActivePackages — a subscription
 * already sitting on one still resolves its name generically through
 * organization_subscriptions -> platform_packages).
 *
 * The effective price for each cycle is always computed server-side via
 * plan_effective_price() — never read off plan_offers directly, even for
 * display — so what a buyer sees here can never drift from what
 * createPlanOrder actually charges.
 */
export async function listActivePlans(supabase: SupabaseClient<Database>): Promise<PlanWithCycles[]> {
  const { data, error } = await supabase
    .from("plans")
    .select(
      "id, name, description, sort_order, " +
        "platform_packages(id, billing_period, price_minor, currency, duration_days, max_branches, max_members, max_staff, status, is_purchasable, sort_order), " +
        "plan_features(id, name, is_enabled, sort_order)",
    )
    .eq("status", "active")
    .eq("is_purchasable", true)
    .order("sort_order", { ascending: true });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw new Error(`Failed to load plans: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as PlanRow[];

  const plans = rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      features: (row.plan_features ?? [])
        .filter((f) => f.is_enabled)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((f) => f.name),
      cycleRows: (row.platform_packages ?? [])
        .filter((c) => c.status === "active" && c.is_purchasable)
        .sort((a, b) => a.sort_order - b.sort_order),
    }))
    .filter((p) => p.cycleRows.length > 0);

  return Promise.all(
    plans.map(async (p) => {
      const cycles = await Promise.all(
        p.cycleRows.map(async (c): Promise<PlanCycle> => {
          const { data: priceRows } = await supabase.rpc("plan_effective_price", { p_package_id: c.id });
          const price = priceRows?.[0];
          return {
            id: c.id,
            billingPeriod: c.billing_period,
            priceMinor: c.price_minor,
            currency: c.currency,
            durationDays: c.duration_days,
            maxBranches: c.max_branches,
            maxMembers: c.max_members,
            maxStaff: c.max_staff,
            offer:
              price?.offer_id && price.discount_type
                ? {
                    discountType: price.discount_type,
                    discountValue: price.discount_value ?? 0,
                    effectivePriceMinor: price.effective_price_minor,
                  }
                : null,
          };
        }),
      );
      return { id: p.id, name: p.name, description: p.description, features: p.features, cycles };
    }),
  );
}

export type RenewalPackage = {
  id: string;
  name: string;
  isDynamic: boolean;
};

/**
 * The buyer's own current package/cycle, looked up directly by id and
 * independent of the global billing_model switch — so a legacy subscriber
 * never loses their "Renew" affordance just because an admin flipped the
 * platform to dynamic mode, and vice versa. Used by the billing page only
 * when the subscription's package_id isn't already present in whichever
 * catalogue the current mode is showing (see BillingPage).
 */
export async function getRenewalPackage(
  supabase: SupabaseClient<Database>,
  packageId: string,
): Promise<RenewalPackage | null> {
  const { data, error } = await supabase
    .from("platform_packages")
    .select("id, name, plan_id")
    .eq("id", packageId)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return null;
    throw new Error(`Failed to load the current package: ${error.message}`);
  }
  if (!data) return null;

  return { id: data.id, name: data.name, isDynamic: data.plan_id !== null };
}
