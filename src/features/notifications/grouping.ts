import type { NotificationRow } from "@/features/notifications/queries";

const MERGE_WINDOW_MS = 5 * 60 * 1000;

/** Presentation only: every source notification remains in history and its
 * read mark remains independent. Never correlate events by display names. */
export type MergedActivityItem =
  | { kind: "single"; row: NotificationRow }
  | { kind: "merged"; primary: NotificationRow; secondary: NotificationRow; memberAdded?: NotificationRow }
  | { kind: "membership"; primary: NotificationRow; memberAdded: NotificationRow };

export type PaymentSubscriptionMap = ReadonlyMap<string, string>;

function sameActionScope(a: NotificationRow, b: NotificationRow): boolean {
  return a.organization_id === b.organization_id && a.branch_id === b.branch_id;
}

function nearby(a: NotificationRow, b: NotificationRow): boolean {
  return Math.abs(Date.parse(a.created_at) - Date.parse(b.created_at)) <= MERGE_WINDOW_MS;
}

export function mergeRelatedActivity(
  rows: readonly NotificationRow[],
  paymentSubscriptionId: PaymentSubscriptionMap,
  memberBySubscriptionId: ReadonlyMap<string, string> = new Map(),
): MergedActivityItem[] {
  const plans = rows.filter((row) =>
    row.type === "plan_changed" && row.entity_type === "member_subscription" && row.entity_id,
  );
  const payments = rows.filter((row) =>
    row.type === "payment_received" && row.entity_type === "payment" && row.entity_id,
  );
  const additions = rows.filter((row) =>
    row.type === "member_added" && row.entity_type === "member" && row.entity_id,
  );
  const consumed = new Set<string>();
  const groups: MergedActivityItem[] = [];

  // Build groups before emitting rows: confirmation can write the membership
  // AFTER its payment, so newest-first iteration alone misses that pair.
  for (const plan of plans) {
    if (consumed.has(plan.id)) continue;
    const paymentCandidates = payments.filter((row) =>
      !consumed.has(row.id) && paymentSubscriptionId.get(row.entity_id!) === plan.entity_id &&
      sameActionScope(plan, row) && nearby(plan, row),
    );
    const payment = paymentCandidates.length === 1 ? paymentCandidates[0] : undefined;
    const matchesAddition = (row: NotificationRow, candidate: NotificationRow) => {
      const delta = Date.parse(candidate.created_at) - Date.parse(row.created_at);
      return candidate.title === "Membership sold" &&
        memberBySubscriptionId.get(candidate.entity_id!) === row.entity_id &&
        sameActionScope(candidate, row) && candidate.created_by === row.created_by &&
        delta >= 0 && delta <= MERGE_WINDOW_MS;
    };
    const candidates = additions.filter((row) => !consumed.has(row.id) && matchesAddition(row, plan));
    // Multiple initial sales near enrollment are ambiguous; retain the
    // separate member event rather than attaching it to an arbitrary plan.
    const memberAdded = candidates.length === 1 &&
      plans.filter((candidate) => matchesAddition(candidates[0], candidate)).length === 1
      ? candidates[0] : undefined;

    if (payment) {
      consumed.add(plan.id);
      consumed.add(payment.id);
      if (memberAdded) consumed.add(memberAdded.id);
      groups.push({ kind: "merged", primary: plan, secondary: payment, memberAdded });
    } else if (memberAdded) {
      consumed.add(plan.id);
      consumed.add(memberAdded.id);
      groups.push({ kind: "membership", primary: plan, memberAdded });
    }
  }

  const groupById = new Map<string, MergedActivityItem>();
  for (const group of groups) {
    const sources = activitySources(group);
    const newest = sources.reduce((a, b) => Date.parse(a.created_at) >= Date.parse(b.created_at) ? a : b);
    groupById.set(newest.id, group);
  }
  return rows.flatMap((row): MergedActivityItem[] => {
    const group = groupById.get(row.id);
    if (group) return [group];
    return consumed.has(row.id) ? [] : [{ kind: "single", row }];
  });
}

export function activitySources(entry: MergedActivityItem): NotificationRow[] {
  if (entry.kind === "single") return [entry.row];
  if (entry.kind === "membership") return [entry.primary, entry.memberAdded];
  return [entry.primary, entry.secondary, ...(entry.memberAdded ? [entry.memberAdded] : [])];
}
