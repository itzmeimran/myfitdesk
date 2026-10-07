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
    // Purchases and grants increase this lifetime total. Ordinary sends,
    // refunds and branch changes mustn't restart the reminder cycle.
    cycle: String(summary.purchasedTotal),
    message: `${message} ${role === "owner" ? "Recharge to keep reminders and receipts going." : "Please ask the owner to recharge."}`,
    action: role === "owner" ? { label: "Recharge credits", href: "/dashboard/whatsapp#buy-credits" } : undefined,
  };
}

/** Keep only the latest cycle per level, rather than growing browser storage
 * with every purchase. Separate levels allow one low and one empty notice. */
export function claimWhatsAppCreditReminder(
  storage: Pick<Storage, "getItem" | "setItem">,
  viewerKey: string,
  reminder: Pick<NonNullable<ReturnType<typeof whatsappCreditReminder>>, "level" | "cycle">,
): boolean {
  const key = `whatsapp-credit-reminder:v2:${viewerKey}:${reminder.level}`;
  if (storage.getItem(key) === reminder.cycle) return false;
  storage.setItem(key, reminder.cycle);
  return true;
}
