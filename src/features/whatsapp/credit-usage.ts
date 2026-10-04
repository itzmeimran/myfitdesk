/** Include granted credits in the total. Net usage accounts for refunds. */
export function creditUsage(balance: number, purchasedTotal: number, usedTotal = 0) {
  const remaining = Math.max(0, balance);
  const total = Math.max(remaining, purchasedTotal, remaining + Math.max(0, usedTotal));
  const usedPercent = total > 0 ? Math.max(0, Math.min(100, (1 - remaining / total) * 100)) : 0;
  return { remaining, total, usedPercent, blackPercent: Math.min(75, usedPercent), rustPercent: Math.max(0, usedPercent - 75) };
}
