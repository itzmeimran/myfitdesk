/** Shared inventory attention rules. Kept free of server imports so the
 * dashboard query and client-side tabs always classify products identically. */
export const STOCK_EXPIRY_HORIZON_DAYS = 30;

export function isLowStock(p: { current_stock: number; low_stock_threshold: number }): boolean {
  return p.current_stock <= p.low_stock_threshold;
}

export function isExpiringSoon(
  p: { expiry_date: string | null; next_batch_expiry?: string | null },
  todayIso: string,
  horizonIso: string,
): boolean {
  const expiry = p.next_batch_expiry ?? p.expiry_date;
  return expiry !== null && expiry >= todayIso && expiry <= horizonIso;
}
