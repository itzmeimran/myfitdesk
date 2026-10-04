"use client";

import { useEffect, useRef } from "react";
import { useToast } from "@/components/Toast";
import type { whatsappCreditReminder } from "@/features/whatsapp/overview-credits";

export function WhatsAppCreditReminder({ organizationId, userId, reminder }: {
  organizationId: string;
  userId: string;
  reminder: ReturnType<typeof whatsappCreditReminder>;
}) {
  const { reminder: showReminder } = useToast();
  const shown = useRef<string | null>(null);
  const level = reminder?.level;
  const message = reminder?.message;
  const href = reminder?.action?.href;
  const label = reminder?.action?.label;

  useEffect(() => {
    const key = `whatsapp-credit-reminder:${organizationId}:${userId}`;
    if (!level || !message) {
      shown.current = null;
      try { sessionStorage.removeItem(key); } catch { /* Storage can be disabled. */ }
      return;
    }
    // One gentle reminder per level per tab; branch changes and realtime
    // refreshes must not repeatedly nag. Recharging resets it.
    const marker = `${key}:${level}`;
    if (shown.current === marker) return;
    try { if (sessionStorage.getItem(key) === level) return; } catch { /* Use the ref instead. */ }
    shown.current = marker;
    try { sessionStorage.setItem(key, level); } catch { /* Use the ref instead. */ }
    showReminder(message, href && label ? { href, label } : undefined);
  }, [organizationId, userId, level, message, href, label, showReminder]);

  return null;
}
