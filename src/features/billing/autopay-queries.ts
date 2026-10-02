import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { getRecurringGateway } from "./server/platform-gateway";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { recurringCycleLabel } from "./autopay-policy";

export type AutoPayView = {
  configured: boolean;
  receiptsEnabled: boolean;
  priceChange: null | { amountMinor: number; currency: string; effectiveAt: string | null; status: string; error: string | null };
  choices: { id: string; name: string; amountMinor: number; currency: string; period: string; totalCount: number }[];
  subscription: null | {
    id: string | null; status: string | null; enabled: boolean; cancelAtEnd: boolean;
    mandateStatus: string | null; method: string | null; nextBillingAt: string | null;
    lastFailedAt: string | null; lastSucceededAt: string | null; failureCode: string | null;
    currentStart: string | null; currentEnd: string; name: string | null;
    amountMinor: number | null; currency: string; period: string | null; setupPending: boolean;
  };
  firstBillingAt: string | null;
};
export async function getAutoPayView(client: SupabaseClient<Database>, orgId: string, billingModel: "dynamic" | "legacy"): Promise<AutoPayView> {
  const unavailable: AutoPayView = { configured: false, receiptsEnabled: false, priceChange: null, choices: [], subscription: null, firstBillingAt: null };
  try { getRecurringGateway(); } catch { return unavailable; }
  const [{ data: sub, error: subError }, { data: ops, error: opError }, { data: packages, error: pkgError }] = await Promise.all([
    client.from("organization_subscriptions").select("*").eq("organization_id", orgId).maybeSingle(),
    client.from("platform_billing_operations").select("*").eq("organization_id", orgId).neq("state", "failed").order("created_at", { ascending: false }).limit(1),
    client.from("platform_packages").select("*").eq("status", "active").eq("is_purchasable", true).order("sort_order"),
  ]);
  for (const error of [subError, opError, pkgError]) {
    if (error && (isMissingColumnError(error) || isMissingTableError(error))) return unavailable;
    if (error) throw new Error(error.message);
  }
  const op = ops?.[0];
  const choices: AutoPayView["choices"] = [];
  for (const pkg of packages ?? []) {
    if ((pkg.plan_id !== null) !== (billingModel === "dynamic")) continue;
    // Setup creates/reuses the environment's plan through the durable catalogue
    // journal. Requiring a plan ID here would block its first-ever creation.
    if (!pkg.recurring_period || !pkg.recurring_interval || !pkg.recurring_total_count) continue;
    const period = recurringCycleLabel(pkg.recurring_period, pkg.recurring_interval);
    if (!period) continue;
    let amount = pkg.price_minor;
    if (pkg.plan_id) {
      const { data: plan, error } = await client.from("plans").select("status, is_purchasable").eq("id", pkg.plan_id).maybeSingle();
      if (error) throw new Error(error.message);
      if (plan?.status !== "active" || !plan.is_purchasable) continue;
      const { data: prices, error: priceError } = await client.rpc("plan_effective_price", { p_package_id: pkg.id });
      if (priceError) throw new Error(priceError.message);
      amount = prices?.[0]?.effective_price_minor ?? 0;
    }
    if (amount < 100) continue;
    choices.push({ id: pkg.id, name: pkg.name, amountMinor: amount, currency: pkg.currency,
      period, totalCount: pkg.recurring_total_count });
  }
  const { data: selectedPackage } = op
    ? await client.from("platform_packages").select("name, recurring_period, recurring_interval").eq("id", op.package_id).maybeSingle()
    : { data: null };
  const { data: preferences, error: prefError } = await client.from("owner_whatsapp_automation_settings")
    .select("saas_receipts_enabled").eq("organization_id", orgId).maybeSingle();
  if (prefError) throw new Error(prefError.message);
  return { configured: true, receiptsEnabled: preferences?.saas_receipts_enabled ?? false,
    priceChange: sub?.renewal_price_status && sub.renewal_price_minor !== null ? { amountMinor: sub.renewal_price_minor,
      currency: sub.renewal_currency ?? "INR", effectiveAt: sub.renewal_price_effective_at, status: sub.renewal_price_status, error: sub.renewal_price_error } : null,
    choices, firstBillingAt: op?.state === "reserved" || op?.state === "submitted" || sub?.recurring_status === "created"
      ? op?.start_at ?? null : new Date(Math.max(new Date(sub?.current_period_end ?? 0).getTime(), Date.now() + 600_000)).toISOString(),
    subscription: sub ? { id: sub.provider_subscription_id, status: sub.recurring_status, enabled: sub.auto_renew,
      cancelAtEnd: sub.cancel_at_period_end, mandateStatus: sub.mandate_status, method: sub.recurring_payment_method,
      nextBillingAt: sub.next_billing_at, lastFailedAt: sub.last_failed_payment_at, lastSucceededAt: sub.last_successful_payment_at,
      failureCode: sub.recurring_failure_code, currentStart: sub.current_period_start, currentEnd: sub.current_period_end,
      name: selectedPackage?.name ?? null, amountMinor: op?.amount_minor ?? null, currency: op?.currency ?? "INR",
      period: selectedPackage ? recurringCycleLabel(selectedPackage.recurring_period, selectedPackage.recurring_interval) : null,
      setupPending: !!op && ["reserved", "submitted"].includes(op.state),
    } : null };
}
