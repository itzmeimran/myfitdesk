import type { ExpiryBoardMember } from "@/features/expiry-watch/board";
import type { MembershipDueRow } from "@/features/payments/membership-dues-calc";

export type QueueMoney = { currency: string; minor: number };

export type MemberFollowUp = {
  memberId: string;
  name: string;
  renewal: ExpiryBoardMember | null;
  dues: MembershipDueRow[];
};

function addAmount(totals: Map<string, number>, currency: string, minor: number) {
  totals.set(currency, (totals.get(currency) ?? 0) + minor);
}

function amounts(totals: Map<string, number>): QueueMoney[] {
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor }));
}

/** One row per member, one due per term, and one renewal estimate per member. */
export function buildMemberFollowUps(
  renewals: readonly ExpiryBoardMember[],
  membershipDues: readonly MembershipDueRow[],
  today: string,
  showFinancialTotals: boolean,
) {
  const rows = new Map<string, MemberFollowUp>();
  const dueTotals = new Map<string, number>();
  const estimateTotals = new Map<string, number>();
  const seenDues = new Set<string>();
  let renewalCount = 0;
  let pricedRenewalCount = 0;

  // Expiry Watch already picks a single current term. Sorting also makes
  // the earliest expiry win if a member appears twice in its input.
  for (const renewal of [...renewals].sort((a, b) =>
    a.endDate.localeCompare(b.endDate) || a.subscriptionId.localeCompare(b.subscriptionId))) {
    if (rows.has(renewal.memberId)) continue;
    rows.set(renewal.memberId, {
      memberId: renewal.memberId,
      name: renewal.name,
      renewal: showFinancialTotals ? renewal : { ...renewal, renewalEstimate: undefined },
      dues: [],
    });
    renewalCount += 1;
    if (showFinancialTotals && renewal.renewalEstimate) {
      addAmount(estimateTotals, renewal.renewalEstimate.currency, renewal.renewalEstimate.minor);
      pricedRenewalCount += 1;
    }
  }

  for (const due of membershipDues) {
    if (due.startDate > today || due.dueMinor <= 0 || seenDues.has(due.subscriptionId)) continue;
    seenDues.add(due.subscriptionId);
    let row = rows.get(due.memberId);
    if (!row) {
      row = { memberId: due.memberId, name: due.memberName, renewal: null, dues: [] };
      rows.set(due.memberId, row);
    }
    row.dues.push(due);
    if (showFinancialTotals) addAmount(dueTotals, due.currency, due.dueMinor);
  }

  const sortedRows = [...rows.values()];
  for (const row of sortedRows) {
    row.dues.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.subscriptionId.localeCompare(b.subscriptionId));
  }
  const actionDate = (row: MemberFollowUp) => {
    const expiry = row.renewal?.endDate;
    const firstDue = row.dues[0]?.startDate ?? "";
    if (!expiry) return firstDue;
    return firstDue && firstDue < expiry ? firstDue : expiry;
  };
  sortedRows.sort((a, b) => actionDate(a).localeCompare(actionDate(b)) || a.memberId.localeCompare(b.memberId));

  return {
    rows: sortedRows,
    renewalCount,
    pricedRenewalCount,
    dueTotals: amounts(dueTotals),
    estimateTotals: amounts(estimateTotals),
  };
}
