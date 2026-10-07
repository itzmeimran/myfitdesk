"use client";

import { useEffect, useRef } from "react";
import { useToast } from "@/components/Toast";
import { claimWhatsAppCreditReminder, type whatsappCreditReminder } from "@/features/whatsapp/overview-credits";

export function WhatsAppCreditReminder({ organizationId, userId, reminder }: {
  organizationId: string;
  userId: string;
  reminder: ReturnType<typeof whatsappCreditReminder>;
}) {
  const { reminder: showReminder } = useToast();
  const shown = useRef(new Set<string>());
  const level = reminder?.level;
  const cycle = reminder?.cycle;
  const message = reminder?.message;
  const href = reminder?.action?.href;
  const label = reminder?.action?.label;

  useEffect(() => {
    if (!level || cycle === undefined || !message) return;
    const viewerKey = `${organizationId}:${userId}`;
    const marker = `${viewerKey}:${level}:${cycle}`;
    if (shown.current.has(marker)) return;
    shown.current.add(marker);
    // Across visits and tabs on this browser: one low and one empty notice
    // per refill, each dismissed by the existing 12-second toast. Never
    // clear the record on a null result (e.g. a temporary query failure).
    try {
      if (!claimWhatsAppCreditReminder(localStorage, viewerKey, { level, cycle })) return;
    } catch {
      // Use tab storage if persistent storage is unavailable, then the ref
      // if both are disabled. Credit reminders mustn't break the dashboard.
      try {
        if (!claimWhatsAppCreditReminder(sessionStorage, viewerKey, { level, cycle })) return;
      } catch { /* The ref still prevents repeated refresh reminders. */ }
    }
    showReminder(message, href && label ? { href, label } : undefined);
  }, [organizationId, userId, level, cycle, message, href, label, showReminder]);

  return null;
}
