import "server-only";
import { z } from "zod";
import type { BulkReminderCategory } from "@/core/membership/status";

const smsEnvSchema = z.object({
  MSG91_AUTH_KEY: z.string().trim().min(1).optional(),
  MSG91_SENDER_ID: z.string().trim().min(1).optional(),
  MSG91_RENEWAL_TEMPLATE_ID: z.string().trim().min(1).optional(),
  // Bulk-reminder templates (src/features/communications) — added alongside
  // the original single renewal template rather than replacing it, so
  // MSG91_RENEWAL_TEMPLATE_ID keeps meaning what it already meant (the
  // per-member RemindSheet send, and the "due for renewal" bulk category,
  // which is the same message). Expiring-soon and expired need their own
  // DLT templates because their approved wording differs (they name a real
  // date); either or both may be left unset, in which case bulk SMS for
  // that one category shows "not configured" rather than sending anything.
  MSG91_EXPIRING_TEMPLATE_ID: z.string().trim().min(1).optional(),
  MSG91_EXPIRED_TEMPLATE_ID: z.string().trim().min(1).optional(),
});

const parsed = smsEnvSchema.safeParse({
  MSG91_AUTH_KEY: process.env.MSG91_AUTH_KEY,
  MSG91_SENDER_ID: process.env.MSG91_SENDER_ID,
  MSG91_RENEWAL_TEMPLATE_ID: process.env.MSG91_RENEWAL_TEMPLATE_ID,
  MSG91_EXPIRING_TEMPLATE_ID: process.env.MSG91_EXPIRING_TEMPLATE_ID,
  MSG91_EXPIRED_TEMPLATE_ID: process.env.MSG91_EXPIRED_TEMPLATE_ID,
});

if (!parsed.success) {
  throw new Error(
    `Invalid MSG91 environment variables:\n${parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n")}`,
  );
}

/**
 * Server-only, and deliberately all-optional unlike serverEnv — MSG91 isn't
 * needed to boot the app, only to actually send SMS. Callers must check
 * `isSmsConfigured` (or handle sendTemplateSms's "not configured" result)
 * rather than assuming these are set.
 */
export const smsEnv = parsed.data;

export const isSmsConfigured = Boolean(
  smsEnv.MSG91_AUTH_KEY && smsEnv.MSG91_SENDER_ID && smsEnv.MSG91_RENEWAL_TEMPLATE_ID,
);

/** Which DLT template id a bulk-reminder category sends through, or null
 * when that category isn't configured on this deployment yet (missing
 * auth/sender, or that category's own template id). Kept as one lookup so
 * a category's SMS availability can never disagree between the queries
 * that report it (Settings/the bulk-communication page) and the sender
 * that actually uses it. */
export function smsTemplateIdFor(category: BulkReminderCategory): string | null {
  if (!smsEnv.MSG91_AUTH_KEY || !smsEnv.MSG91_SENDER_ID) return null;
  switch (category) {
    case "due":
      return smsEnv.MSG91_RENEWAL_TEMPLATE_ID ?? null;
    case "expiring_soon":
      return smsEnv.MSG91_EXPIRING_TEMPLATE_ID ?? null;
    case "expired":
      return smsEnv.MSG91_EXPIRED_TEMPLATE_ID ?? null;
  }
}
