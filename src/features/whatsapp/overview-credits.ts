import type { WhatsAppCreditSummary } from "./credits";
import type { Role } from "@/core/auth/permissions";

export const LOW_WHATSAPP_CREDIT_THRESHOLD = 50;

/** Grants, purchases and previous usage all count as WhatsApp adoption. */
export function hasWhatsAppCredits(summary: WhatsAppCreditSummary): boolean {
  return summary.balance > 0 || summary.purchasedTotal > 0 || summary.usedTotal > 0;
}

export function whatsappCreditReminder(summary: WhatsAppCreditSummary, role: Role) {
  if (!hasWhatsAppCredits(summary) || summary.balance > LOW_WHATSAPP_CREDIT_THRESHOLD) return null;
  const exhausted = summary.balance === 0;
  const balance = summary.balance.toLocaleString("en-IN");
  const message = exhausted
    ? "Your gym has no WhatsApp credits left."
    : `Your gym has ${balance} WhatsApp ${summary.balance === 1 ? "credit" : "credits"} left.`;
  return {
    level: exhausted ? "empty" : "low",
    message: `${message} ${role === "owner" ? "Recharge to keep reminders and receipts going." : "Please ask the owner to recharge."}`,
    action: role === "owner" ? { label: "Recharge credits", href: "/dashboard/whatsapp#buy-credits" } : undefined,
  };
}
