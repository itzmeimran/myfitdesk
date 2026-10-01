/**
 * Pure rules for "this member still owes money on their membership".
 *
 * The same definition the member profile uses (`getMemberPaymentContext` →
 * `outstandingMinor`): what the membership was agreed at, minus the payments
 * that actually succeeded against it. A payment still awaiting confirmation is
 * NOT subtracted — it is not money in hand yet, and it already has its own row
 * on the Payments screen. Keeping one definition is what stops this screen and
 * the member's own page from showing two different "due" figures.
 *
 * No server imports, so it runs under plain node in the test suite.
 */

export type DueCandidate = {
  subscriptionId: string;
  memberId: string;
  memberName: string;
  memberPhone: string | null;
  planName: string;
  startDate: string;
  endDate: string;
  status: "active" | "frozen" | "expired";
  agreedPriceMinor: number;
  currency: string;
};

export type MembershipDueRow = DueCandidate & {
  paidMinor: number;
  dueMinor: number;
};

export function dueMinorFor(agreedPriceMinor: number, paidMinor: number): number {
  return Math.max(0, agreedPriceMinor - paidMinor);
}

/**
 * Folds candidates and the money paid against them into the rows to show:
 * only those with something owed, most overdue (earliest start) first, ties
 * broken by who owes more so the biggest gap leads.
 */
export function buildMembershipDues(
  candidates: DueCandidate[],
  paidBySubscriptionId: ReadonlyMap<string, number>,
): MembershipDueRow[] {
  const rows: MembershipDueRow[] = [];
  for (const c of candidates) {
    const paidMinor = paidBySubscriptionId.get(c.subscriptionId) ?? 0;
    const dueMinor = dueMinorFor(c.agreedPriceMinor, paidMinor);
    if (dueMinor > 0) rows.push({ ...c, paidMinor, dueMinor });
  }
  return rows.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      b.dueMinor - a.dueMinor ||
      a.subscriptionId.localeCompare(b.subscriptionId),
  );
}

/** "Overdue" once the membership has started (the member is already using
 * something they haven't paid for); "Upcoming" while it's booked for later. */
export function dueTiming(startDate: string, todayIso: string): "overdue" | "upcoming" {
  return startDate <= todayIso ? "overdue" : "upcoming";
}
