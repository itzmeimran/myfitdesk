export type AutoPayFields = {
  recurring_environment: string | null; provider_plan_id: string | null; recurring_status: string | null;
  mandate_status: string | null; recurring_payment_method: string | null; next_billing_at: string | null;
  cancel_at_period_end: boolean; recurring_cancel_requested_at: string | null; recurring_synced_at: string | null;
  last_successful_payment_at: string | null; last_failed_payment_at: string | null; recurring_failure_code: string | null;
  renewal_price_minor: number | null; renewal_currency: string | null; renewal_price_effective_at: string | null;
  renewal_price_status: string | null; renewal_price_error: string | null;
};
export type RecurringPackageFields = {
  recurring_plan_versions: Record<string, unknown>;
  razorpay_plan_test_id: string | null; razorpay_plan_live_id: string | null;
  recurring_period: string | null; recurring_interval: number | null; recurring_total_count: number | null;
};
export type BillingOperation = {
  id: string; organization_id: string; package_id: string; environment: "test" | "live";
  provider_plan_id: string; amount_minor: number; currency: string; start_at: string; initiated_by: string | null;
  provider_subscription_id: string | null; state: "reserved" | "submitted" | "linked" | "terminal" | "failed"; created_at: string;
  price_change_amount_minor: number | null; price_change_currency: string | null; price_change_effective_at: string | null;
  price_change_requested_at: string | null;
  price_change_status: string | null; price_change_started_at: string | null; price_change_checked_at: string | null;
  price_change_error: string | null; price_change_notice_claimed_at: string | null;
};
