/**
 * Every message this app can send goes through one of these templates.
 * WhatsApp's Cloud API only allows free-form text inside a 24-hour window
 * after the member last messaged the business — outside that window, only a
 * pre-approved template message is deliverable (plan.md §9's "WhatsApp
 * reality"). So there is no "send arbitrary text" path here by design.
 *
 * `name`/`language` must exactly match a template already created and
 * APPROVED in the gym's Meta WhatsApp Manager — this app has no way to
 * create or approve templates on a gym's behalf, only to reference ones a
 * human already got approved. Sending a name that doesn't match an approved
 * template fails with a clear "template not approved" error (see errors.ts).
 */
export type WhatsAppTemplateKey =
  | "welcome_member"
  | "membership_renewal"
  | "membership_expiry"
  | "membership_due"
  | "membership_expired"
  | "payment_success"
  | "payment_reminder";

export type WhatsAppTemplateDefinition = {
  name: string;
  language: string;
  variableCount: number;
  description: string;
  /** For the Settings/dev-reference UI — not sent anywhere. */
  sample: string;
};

export const WHATSAPP_TEMPLATES: Record<WhatsAppTemplateKey, WhatsAppTemplateDefinition> = {
  welcome_member: {
    name: "welcome_member",
    language: "en",
    variableCount: 2,
    description: "Sent when a new member joins.",
    sample: "Hi {{1}}, welcome to {{2}}! We're glad to have you.",
  },
  membership_renewal: {
    name: "membership_renewal",
    language: "en",
    variableCount: 3,
    description: "Sent when a membership is renewed.",
    sample: "Hi {{1}}, your membership at {{2}} has been renewed through {{3}}.",
  },
  membership_expiry: {
    name: "membership_expiry",
    language: "en",
    variableCount: 3,
    description: "Sent ahead of a membership's expiry date. Also used by bulk WhatsApp's \"Expiring Soon\" category — same message.",
    sample: "Hi {{1}}, your membership at {{2}} expires on {{3}}.",
  },
  // Bulk WhatsApp (src/features/communications) needs these two on top of
  // the three templates above: "due" has no specific date to name (the term
  // has already lapsed into the gym's grace period, membership_expiry's
  // "expires on {{3}}" would read wrong), and "expired" is past tense,
  // which membership_expiry also isn't. Same rule as every template above:
  // must already be created and Meta-approved before a send using it works.
  membership_due: {
    name: "membership_due",
    language: "en",
    variableCount: 2,
    description: "Bulk reminder for members whose membership is due for renewal (no specific date).",
    sample: "Hi {{1}}, your membership at {{2}} is due for renewal. Please renew to continue your workouts.",
  },
  membership_expired: {
    name: "membership_expired",
    language: "en",
    variableCount: 3,
    description: "Bulk reminder for members whose membership has already expired.",
    sample: "Hi {{1}}, your membership at {{2}} expired on {{3}}. Please renew to continue your workouts.",
  },
  payment_success: {
    name: "payment_success",
    language: "en",
    variableCount: 3,
    description: "Sent after a payment is recorded as successful.",
    sample: "Hi {{1}}, we've received your payment of {{2}} at {{3}}. Thank you!",
  },
  payment_reminder: {
    name: "payment_reminder",
    language: "en",
    variableCount: 3,
    description: "Sent to nudge a member about a due or pending payment.",
    sample: "Hi {{1}}, a payment of {{2}} is due for your membership at {{3}}.",
  },
};

/** Validates the variable count matches the template before it's sent — a
 * mismatch means a caller bug, not something Meta should reject at cost. */
export function resolveTemplateVariables(key: WhatsAppTemplateKey, variables: string[]): string[] {
  const def = WHATSAPP_TEMPLATES[key];
  if (variables.length !== def.variableCount) {
    throw new Error(`Template "${key}" expects ${def.variableCount} variable(s), got ${variables.length}.`);
  }
  return variables;
}
