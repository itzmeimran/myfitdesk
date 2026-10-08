/** Shared inventory attention rules. Kept free of server imports so the
 * dashboard query and client-side tabs always classify products identically. */
export const STOCK_EXPIRY_HORIZON_DAYS = 30;

export function isLowStock(p: { current_stock: number; low_stock_threshold: number }): boolean {
  return p.current_stock <= p.low_stock_threshold;
}

export function isExpiringSoon(
  p: { expiry_date: string | null; next_batch_expiry?: string | null; current_stock?: number; expiring_stock?: number },
  todayIso: string,
  horizonIso: string,
): boolean {
  if (p.current_stock === 0) return false;
  if (p.expiring_stock !== undefined) return p.expiring_stock > 0;
  const expiry = p.next_batch_expiry ?? p.expiry_date;
  return expiry !== null && expiry >= todayIso && expiry <= horizonIso;
}

export function isExpired(p: { expired_stock?: number; expiry_date: string | null; current_stock: number }, todayIso: string): boolean {
  return p.expired_stock !== undefined ? p.expired_stock > 0 : p.current_stock > 0 && p.expiry_date !== null && p.expiry_date < todayIso;
}

export function stockSummary(
  product: { current_stock: number; expiry_date: string | null },
  batches: { remaining_quantity: number; expiry_date: string | null }[], todayIso: string, horizonIso: string,
) {
  const tracked = batches.reduce((sum, batch) => sum + batch.remaining_quantity, 0);
  const unbatched_stock = Math.max(0, product.current_stock - tracked);
  let expired_stock = 0;
  let expiring_stock = 0;
  let next_batch_expiry: string | null = null;
  for (const batch of batches) {
    if (!batch.expiry_date || batch.remaining_quantity <= 0) continue;
    if (batch.expiry_date < todayIso) expired_stock += batch.remaining_quantity;
    else {
      if (!next_batch_expiry || batch.expiry_date < next_batch_expiry) next_batch_expiry = batch.expiry_date;
      if (batch.expiry_date <= horizonIso) expiring_stock += batch.remaining_quantity;
    }
  }
  if (unbatched_stock > 0 && product.expiry_date) {
    if (product.expiry_date < todayIso) expired_stock += unbatched_stock;
    else {
      if (!next_batch_expiry || product.expiry_date < next_batch_expiry) next_batch_expiry = product.expiry_date;
      if (product.expiry_date <= horizonIso) expiring_stock += unbatched_stock;
    }
  }
  expired_stock = Math.min(product.current_stock, expired_stock);
  const sellable_stock = Math.max(0, product.current_stock - expired_stock);
  expiring_stock = Math.min(sellable_stock, expiring_stock);
  if (sellable_stock === 0) next_batch_expiry = null;
  return { next_batch_expiry, expired_stock, expiring_stock, unbatched_stock, sellable_stock, batch_stock_mismatch: tracked > product.current_stock };
}
