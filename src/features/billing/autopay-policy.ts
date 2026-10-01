export type BillingEnvironment = "test" | "live";
export const TERMINAL_RECURRING_STATUSES = new Set(["cancelled", "completed", "expired"]);
export function recurringCycleLabel(period: string | null, interval: number | null): string | null {
  if (period === "yearly" && interval === 1) return "year";
  if (period === "monthly" && interval === 1) return "month";
  if (period === "monthly" && interval === 3) return "quarter";
  if (period === "monthly" && interval === 6) return "6 months";
  return null;
}
export const SUBSCRIPTION_EVENTS = new Set([
  "subscription.authenticated", "subscription.activated", "subscription.charged",
  "subscription.pending", "subscription.halted", "subscription.paused", "subscription.resumed",
  "subscription.cancelled", "subscription.completed", "subscription.updated",
]);
export function resolveRecurringEnvironment(keyId: string, environment: string | undefined, vercelEnv?: string, supabaseUrl?: string): BillingEnvironment {
  if (environment !== "test" && environment !== "live") throw new Error("Set RAZORPAY_BILLING_ENVIRONMENT before enabling AutoPay.");
  if (!keyId.startsWith(`rzp_${environment}_`)) throw new Error("Razorpay keys do not match the billing environment.");
  if (environment === "live" && vercelEnv !== "production") throw new Error("Live AutoPay is allowed only on a production deployment.");
  // Repository AGENTS.md records these owner-confirmed DEV/PROD projects.
  // A Vercel production deployment can still target DEV, so VERCEL_ENV alone
  // is insufficient protection against collecting live money during development.
  if (supabaseUrl) {
    const host = new URL(supabaseUrl).hostname;
    if (environment === "live" && host !== "clbphruocsqsmklmrloq.supabase.co") throw new Error("Live AutoPay requires the production Supabase project.");
    if (environment === "test" && host === "clbphruocsqsmklmrloq.supabase.co") throw new Error("Test AutoPay must not write to the production database.");
  }
  return environment;
}
export function recurringStatusLabel(status: string | null, cancelAtEnd = false): string {
  if (cancelAtEnd) return "Cancellation scheduled";
  switch (status) {
    case "created": return "Pending authorization";
    case "authenticated": return "Authorized — awaiting first charge";
    case "active": return "Active";
    case "pending": return "Payment pending";
    case "halted": return "AutoPay requires attention";
    case "paused": return "Paused";
    case "cancelled": return "Cancelled";
    case "completed": return "Completed";
    case "expired": return "Authorization expired";
    default: return "Disabled";
  }
}
export function recurringMethodLabel(method: string | null): string | null {
  if (method === "upi") return "UPI AutoPay";
  if (method === "card") return "Card recurring mandate";
  if (method === "emandate" || method === "netbanking") return "eMandate";
  return null;
}
