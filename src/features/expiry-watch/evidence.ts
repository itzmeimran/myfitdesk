export type ExpiryReminderEvidence = "none" | "failed" | "opened" | "queued" | "sent" | "delivered";

export type ExpiryReminderEvidenceEvent = {
  subscriptionId: string;
  evidence: Exclude<ExpiryReminderEvidence, "none">;
  localDate: string;
};

export type ExpiryReminderEvidenceSummary = {
  today: ExpiryReminderEvidence;
  ever: ExpiryReminderEvidence;
};

const EVIDENCE_RANK: Record<ExpiryReminderEvidence, number> = {
  none: 0,
  failed: 1,
  opened: 2,
  queued: 3,
  sent: 4,
  delivered: 5,
};

/** Delivery evidence wins over intent; opening a chat never becomes "sent". */
export function strongerExpiryReminderEvidence(
  left: ExpiryReminderEvidence,
  right: ExpiryReminderEvidence,
): ExpiryReminderEvidence {
  return EVIDENCE_RANK[right] > EVIDENCE_RANK[left] ? right : left;
}

export function whatsappStatusToExpiryEvidence(
  status: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped",
): Exclude<ExpiryReminderEvidence, "none" | "opened"> | null {
  if (status === "queued" || status === "processing") return "queued";
  if (status === "sent") return "sent";
  if (status === "delivered" || status === "read") return "delivered";
  if (status === "failed") return "failed";
  // "skipped" was never attempted or charged, so it is not delivery evidence.
  return null;
}

export function trackedReminderStatusToEvidence(
  status: "pending" | "manual_sent" | "queued" | "accepted" | "sent" | "delivered" | "failed",
): Exclude<ExpiryReminderEvidence, "none" | "opened"> | null {
  if (status === "queued" || status === "accepted") return "queued";
  if (status === "manual_sent" || status === "sent") return "sent";
  if (status === "delivered") return "delivered";
  if (status === "failed") return "failed";
  return null;
}

export function summarizeExpiryReminderEvidence(
  events: ExpiryReminderEvidenceEvent[],
  todayIso: string,
): Map<string, ExpiryReminderEvidenceSummary> {
  const summaries = new Map<string, ExpiryReminderEvidenceSummary>();
  const latestDateBySubscription = new Map<string, string>();

  for (const event of events) {
    const current = summaries.get(event.subscriptionId) ?? { today: "none", ever: "none" };
    const latestDate = latestDateBySubscription.get(event.subscriptionId);
    if (!latestDate || event.localDate > latestDate) {
      current.ever = event.evidence;
      latestDateBySubscription.set(event.subscriptionId, event.localDate);
    } else if (event.localDate === latestDate) {
      current.ever = strongerExpiryReminderEvidence(current.ever, event.evidence);
    }
    if (event.localDate === todayIso) {
      current.today = strongerExpiryReminderEvidence(current.today, event.evidence);
    }
    summaries.set(event.subscriptionId, current);
  }

  return summaries;
}
