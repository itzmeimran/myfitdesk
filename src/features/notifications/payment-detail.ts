import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinor } from "@/core/money/format";
import { methodLabel } from "@/features/payments/method-label";

/** Who paid, for what, and how — the parts a bare "Payment confirmed /
 * ₹2,800.00" notification never carried. */
export type PaymentNotificationDetail = {
  memberName: string | null;
  /** The membership plan this payment funds, or null for a payment that isn't
   * tied to one. */
  planName: string | null;
  amountMinor: number;
  currency: string;
  method: string;
};

/**
 * Looks up the payment behind each notification in three batched queries
 * (payments, members, subscriptions — never one per row). Swallows every
 * error: worst case a row falls back to its plain "₹2,800.00" text, never a
 * broken feed. RLS still applies, so a payment the viewer may not read simply
 * isn't in the map.
 */
export async function loadPaymentNotificationDetails(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  paymentIds: readonly string[],
): Promise<Map<string, PaymentNotificationDetail>> {
  const details = new Map<string, PaymentNotificationDetail>();
  if (paymentIds.length === 0) return details;

  const { data: payments, error } = await supabase
    .from("payments")
    .select("id, member_id, subscription_id, amount_minor, currency, method, renewal_plan_name")
    .eq("organization_id", organizationId)
    .in("id", [...paymentIds]);
  if (error || !payments || payments.length === 0) return details;

  const memberIds = [...new Set(payments.map((p) => p.member_id))];
  const subscriptionIds = [
    ...new Set(payments.map((p) => p.subscription_id).filter((id): id is string => Boolean(id))),
  ];

  const [membersResult, subscriptionsResult] = await Promise.all([
    supabase
      .from("members")
      .select("id, first_name, last_name")
      .eq("organization_id", organizationId)
      .in("id", memberIds),
    subscriptionIds.length > 0
      ? supabase
          .from("member_subscriptions")
          .select("id, plan_name_snapshot")
          .eq("organization_id", organizationId)
          .in("id", subscriptionIds)
      : Promise.resolve({ data: [] as { id: string; plan_name_snapshot: string }[] }),
  ]);

  const nameByMember = new Map(
    (membersResult.data ?? []).map((m) => [m.id, `${m.first_name} ${m.last_name ?? ""}`.trim()]),
  );
  const planBySubscription = new Map(
    (subscriptionsResult.data ?? []).map((s) => [s.id, s.plan_name_snapshot]),
  );

  for (const p of payments) {
    details.set(p.id, {
      memberName: nameByMember.get(p.member_id) || null,
      planName:
        (p.subscription_id ? planBySubscription.get(p.subscription_id) : null) ??
        p.renewal_plan_name ??
        null,
      amountMinor: p.amount_minor,
      currency: p.currency,
      method: p.method,
    });
  }
  return details;
}

/** One readable sentence: "Priya Sharma paid ₹2,800.00 for Monthly · UPI". */
export function describePaymentNotification(
  type: string,
  detail: PaymentNotificationDetail,
): string {
  const amount = formatMinor(detail.amountMinor, detail.currency);
  const who = detail.memberName ?? "A member";
  const forPlan = detail.planName ? ` for ${detail.planName}` : "";
  const method = methodLabel(detail.method);

  if (type === "payment_refunded") {
    return `${amount} refunded to ${who}${forPlan} · ${method}`;
  }
  return `${who} paid ${amount}${forPlan} · ${method}`;
}
