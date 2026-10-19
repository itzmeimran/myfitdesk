import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { formatMinorTrimmed } from "@/core/money/format";
import { formatDisplayName } from "@/core/ui/display-name";
import { methodLabel } from "@/features/payments/method-label";
import { activitySources, type MergedActivityItem } from "./grouping";
import type { NotificationRow } from "./queries";

type Subscription = Pick<Database["public"]["Tables"]["member_subscriptions"]["Row"],
  "id" | "member_id" | "plan_name_snapshot" | "agreed_price_minor" | "currency">;
type Payment = Pick<Database["public"]["Tables"]["payments"]["Row"],
  "id" | "member_id" | "subscription_id" | "renewal_plan_name" | "amount_minor" | "currency" | "status" | "method">;
type ActivityDetails = {
  subscriptions: ReadonlyMap<string, Subscription>;
  payments: ReadonlyMap<string, Payment>;
  names: ReadonlyMap<string, string>;
};

/** Batched, organization-scoped and RLS-bound. Only visible source events
 * are enriched; missing/inaccessible records retain their historical copy. */
export async function loadActivityDetails(
  client: SupabaseClient<Database>,
  organizationId: string,
  entries: readonly MergedActivityItem[],
  paymentSubscriptionId: ReadonlyMap<string, string> = new Map(),
): Promise<ActivityDetails> {
  const rows = entries.flatMap(activitySources);
  const idsFor = (entity: string) => [...new Set(rows.filter((r) => r.entity_type === entity && r.entity_id).map((r) => r.entity_id!))];
  const paymentIds = idsFor("payment");
  const subscriptionIds = [...new Set([
    ...idsFor("member_subscription"),
    ...paymentIds.map((id) => paymentSubscriptionId.get(id)).filter((id): id is string => Boolean(id)),
  ])];
  const [subscriptionsResult, paymentsResult] = await Promise.all([
    subscriptionIds.length ? client.from("member_subscriptions")
      .select("id, member_id, plan_name_snapshot, agreed_price_minor, currency")
      .eq("organization_id", organizationId).in("id", subscriptionIds) : Promise.resolve({ data: [] }),
    paymentIds.length ? client.from("payments")
      .select("id, member_id, subscription_id, renewal_plan_name, amount_minor, currency, status, method")
      .eq("organization_id", organizationId).in("id", paymentIds) : Promise.resolve({ data: [] }),
  ]);
  const subscriptions = new Map((subscriptionsResult.data ?? []).map((s) => [s.id, s]));
  const payments = new Map((paymentsResult.data ?? []).map((p) => [p.id, p]));
  const memberIds = [...new Set([
    ...idsFor("member"),
    ...[...subscriptions.values()].map((s) => s.member_id),
    ...[...payments.values()].map((p) => p.member_id),
  ])];
  const membersResult = memberIds.length ? await client.from("members")
    .select("id, first_name, last_name").eq("organization_id", organizationId).in("id", memberIds) : { data: [] };
  const names = new Map((membersResult.data ?? []).map((m) => [
    m.id, formatDisplayName(`${m.first_name} ${m.last_name ?? ""}`),
  ]));
  return { subscriptions, payments, names };
}

function membershipTitle(row: NotificationRow): string {
  return row.title === "Membership sold" ? "New membership" : row.title;
}

function paymentLabel(payment: Payment, row: NotificationRow): string {
  if (row.type !== "payment_received") return row.title;
  switch (payment.status) {
    case "pending_confirmation": return "Awaiting confirmation";
    case "voided": return "Payment voided";
    case "refunded": return "Payment refunded";
    case "cancelled": return "Payment cancelled";
    default: return "Payment recorded";
  }
}

export function presentActivity(entry: MergedActivityItem, details: ActivityDetails) {
  const row = entry.kind === "single" ? entry.row : entry.primary;
  const sources = activitySources(entry);
  const subscription = row.entity_type === "member_subscription" && row.entity_id
    ? details.subscriptions.get(row.entity_id) : undefined;
  const paymentRow = entry.kind === "merged" ? entry.secondary
    : row.entity_type === "payment" ? row : undefined;
  const payment = paymentRow?.entity_id ? details.payments.get(paymentRow.entity_id) : undefined;
  const memberId = subscription?.member_id ?? payment?.member_id ??
    (row.entity_type === "member" ? row.entity_id : null);
  const name = memberId ? details.names.get(memberId) : undefined;
  const title = row.type === "plan_changed" ? membershipTitle(row) : row.title;
  let subtitle = row.description;
  let metadata: string | null = null;
  if (subscription) {
    subtitle = [name, subscription.plan_name_snapshot].filter(Boolean).join(" · ");
    metadata = formatMinorTrimmed(subscription.agreed_price_minor, subscription.currency);
    if (payment && paymentRow) {
      // Payment can be a deposit or include a joining fee: use the actual
      // transaction amount rather than substituting the plan's price.
      metadata = `${formatMinorTrimmed(payment.amount_minor, payment.currency)} · ${paymentLabel(payment, paymentRow)}`;
    } else if (paymentRow) {
      metadata = `${metadata} · ${paymentRow.title}`;
    }
  } else if (payment && paymentRow) {
    const planName = (payment.subscription_id ? details.subscriptions.get(payment.subscription_id)?.plan_name_snapshot : null) ?? payment.renewal_plan_name;
    subtitle = [name ?? "Member", planName].filter(Boolean).join(" · ");
    metadata = `${formatMinorTrimmed(payment.amount_minor, payment.currency)} · ${paymentLabel(payment, paymentRow)} · ${methodLabel(payment.method)}`;
  } else if (row.type === "member_added") {
    // A new member enrolled with a membership carries "Name · Plan — ₹X" so the
    // one notification for the whole enrolment says what was bought.
    const [namePart, ...detailParts] = (subtitle ?? "").split(" · ");
    subtitle = name ?? (namePart ? formatDisplayName(namePart) : null);
    if (detailParts.length > 0) metadata = detailParts.join(" · ");
  } else if (entry.kind === "merged") {
    metadata = entry.secondary.title;
  }
  const newest = sources.reduce((a, b) => Date.parse(a.created_at) >= Date.parse(b.created_at) ? a : b);
  return { title, subtitle, metadata, createdAt: newest.created_at };
}
