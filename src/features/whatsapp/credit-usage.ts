/** Balance is the source of truth after refunds; cumulative purchases are
 * the total represented by the bar. Usage above 75% enters the rust zone. */
export function creditUsage(balance: number, purchasedTotal: number) {
  const remaining = Math.max(0, balance);
  const total = Math.max(0, purchasedTotal);
  const usedPercent = total > 0 ? Math.max(0, Math.min(100, (1 - remaining / total) * 100)) : 0;
  return { remaining, total, usedPercent, blackPercent: Math.min(75, usedPercent), rustPercent: Math.max(0, usedPercent - 75) };
}
