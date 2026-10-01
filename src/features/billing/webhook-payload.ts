/** Persist only operational data; omit card, VPA, customer contact and credentials. */
export function safeBillingWebhookPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = { event: payload.event, created_at: payload.created_at, account_id: payload.account_id };
  const entities = payload.payload as Record<string, { entity?: Record<string, unknown> }> | undefined;
  const nested: Record<string, unknown> = {};
  const allowed = ["id", "entity", "status", "plan_id", "subscription_id", "invoice_id", "order_id", "amount", "amount_paid", "amount_due", "currency", "captured", "method", "payment_method", "start_at", "current_start", "current_end", "charge_at", "paid_count", "ended_at", "created_at", "error_code", "reference_id", "receipt"];
  for (const key of ["payment", "subscription", "order", "payment_link"]) {
    const entity = entities?.[key]?.entity;
    if (!entity) continue;
    const value: Record<string, unknown> = {};
    for (const field of allowed) if (entity[field] !== undefined) value[field] = entity[field];
    const notes = entity.notes as Record<string, unknown> | undefined;
    value.notes = Object.fromEntries(Object.entries(notes ?? {}).filter(([name]) => name.startsWith("fitdesk_") || name === "environment"));
    nested[key] = { entity: value };
  }
  safe.payload = nested;
  return safe;
}
