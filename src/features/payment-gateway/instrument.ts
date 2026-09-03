/** Turns a gateway's raw payment-method metadata (payments.provider_metadata)
 * into the receipt's real "Instrument" and "Paid from" rows — only ever
 * populated for a payment that actually went through a connected gateway,
 * never fabricated for an offline (cash/manually-confirmed-UPI) payment. */

type Metadata = Record<string, unknown> | null;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

export function describeInstrument(metadata: Metadata): string | null {
  if (!metadata) return null;
  const method = metadata.method as string | undefined;
  if (!method) return null;

  if (method === "upi") {
    const vpa = extractVpa(metadata);
    return vpa ? `UPI · ${vpa}` : "UPI";
  }
  if (method === "card") {
    const card = asRecord(metadata.card);
    const parts = [card?.network as string | undefined, card?.last4 ? `•••• ${card.last4}` : null].filter(Boolean);
    return parts.length > 0 ? `Card · ${parts.join(" ")}` : "Card";
  }
  if (method === "netbanking") {
    const bank = metadata.bank as string | undefined;
    return bank ? `Net banking · ${bank}` : "Net banking";
  }
  if (method === "wallet") {
    const wallet = metadata.wallet as string | undefined;
    return wallet ? `Wallet · ${wallet}` : "Wallet";
  }
  return method.charAt(0).toUpperCase() + method.slice(1);
}

export function extractVpa(metadata: Metadata): string | null {
  if (!metadata) return null;
  const direct = metadata.vpa as string | undefined;
  if (direct) return direct;
  const upi = asRecord(metadata.upi);
  return (upi?.vpa as string | undefined) ?? null;
}
