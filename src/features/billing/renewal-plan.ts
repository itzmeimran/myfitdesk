import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { getRecurringGateway } from "./server/platform-gateway";
import { razorpayClient, RazorpayError, type RazorpayPlan } from "@/features/payment-gateway/providers/razorpay";
type PlanVersion = { version: string; state: string; package_id: string; environment: string; amount_minor: number;
  currency: string; period: string; interval: number; name: string; provider_plan_id?: string };
function validate(plan: RazorpayPlan, version: PlanVersion) {
  if (plan.item.amount !== version.amount_minor || plan.item.currency !== version.currency || plan.period !== version.period || plan.interval !== version.interval) {
    throw new Error("Razorpay plan does not match the current renewal price/cycle.");
  }
}
/** Catalogue-level API journal shares a plan across owners at the same price.
 * A submitted POST is reconciled via notes; it is never blindly submitted twice. */
export async function ensureCurrentRenewalPlan(client: SupabaseClient<Database>, packageId: string) {
  const { credentials, environment } = getRecurringGateway();
  const { data, error } = await client.rpc("reserve_platform_renewal_plan", { p_package: packageId, p_environment: environment });
  if (error || !data) throw new Error(error?.message ?? "Couldn't reserve the renewal plan.");
  const version = data as unknown as PlanVersion;
  if (version.environment !== environment || version.package_id !== packageId) throw new Error("Renewal plan environment/binding mismatch.");
  const finish = async (planId: string | null, failed = false) => {
    const { error } = await client.rpc("finish_platform_renewal_plan", { p_package: packageId, p_version: version.version,
      p_provider_plan: planId, p_failed: failed });
    if (error) throw new Error(error.message);
  };
  if (version.state === "ready" && version.provider_plan_id) {
    const plan = await razorpayClient.fetchPlan(credentials, version.provider_plan_id); validate(plan, version);
    await finish(plan.id); return plan.id;
  }
  if (version.state === "reserved") {
    const { data: pkg, error } = await client.from("platform_packages").select("razorpay_plan_test_id, razorpay_plan_live_id").eq("id", packageId).single();
    if (error) throw new Error(error.message);
    const mapped = environment === "test" ? pkg.razorpay_plan_test_id : pkg.razorpay_plan_live_id;
    if (mapped) {
      const plan = await razorpayClient.fetchPlan(credentials, mapped);
      if (plan.item.amount === version.amount_minor && plan.item.currency === version.currency && plan.period === version.period && plan.interval === version.interval) {
        await finish(plan.id); return plan.id;
      }
    }
  }
  let plan;
  if (version.state === "submitted") {
    plan = await razorpayClient.findPlanByVersion(credentials, version.version);
    if (!plan) throw new Error("Renewal plan creation is being reconciled. Try again shortly or contact support.");
  } else {
    const { data: claimed, error } = await client.rpc("claim_platform_renewal_plan", { p_package: packageId, p_version: version.version });
    if (error) throw new Error(error.message);
    if (!claimed) throw new Error("Renewal plan is being prepared. Try again shortly.");
    try {
      plan = await razorpayClient.createPlan(credentials, { period: version.period, interval: version.interval,
        item: { name: `${version.name} — ${version.period}/${version.interval}`, amount: version.amount_minor, currency: version.currency },
        notes: { fitdesk_price_version: version.version, fitdesk_package_id: packageId, environment } });
    } catch (error) {
      if (error instanceof RazorpayError && ["invalid_request", "unauthorized"].includes(error.kind)) await finish(null, true);
      throw error;
    }
  }
  validate(plan, version); await finish(plan.id); return plan.id;
}
