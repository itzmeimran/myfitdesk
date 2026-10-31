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
  | "membership_expired_today"
  | "payment_success"
  | "payment_reminder"
  | "inventory_invoice";

/**
 * Which Meta template category this message bills as (whatsapp_credit_rates
 * — utility=5/marketing=12/authentication=1 credit by default, but the rate
 * table is the real source of truth, never a number copied into a
 * component). All seven templates below are genuinely utility/service
 * messages under Meta's own definition (account and transaction
 * notifications, not promotional content) — there is currently no marketing
 * template in this registry at all, so nothing in this app has ever
 * exercised the marketing rate. Adding one is just adding a key here with
 * `category: "marketing"`; `sendWhatsAppMessage` and every UI that reads
 * this registry (Templates tab, credit-cost copy) pick it up with no other
 * change needed.
 */
export type WhatsAppTemplateCategory = "utility" | "marketing" | "authentication";

/** MyFitDesk-owned system templates. These always use the managed sender,
 * never a gym's Embedded Signup sender, and are intentionally separate from
 * the member-notification registry below. */
export const WHATSAPP_SYSTEM_TEMPLATES = {
  MEMBER_INVITATION: "member_invitation",
  LOGIN_OTP: "login_otp",
} as const;

/**
 * This registry is only the app's fallback/internal contract; it does not
 * claim approval. Operational screens and campaign starts now fetch the
 * active WABA's catalogue directly from Meta and use that live status.
 */
export type WhatsAppTemplateApproval = "assumed_approved";

export type WhatsAppTemplateDefinition = {
  name: string;
  language: string;
  variableCount: number;
  description: string;
  category: WhatsAppTemplateCategory;
  approval: WhatsAppTemplateApproval;
  /** Short, human labels for where this template is actually invoked today
   * — grepped from real call sites, not aspirational. An empty array is a
   * real, meaningful state: a template that exists and is presumably
   * approved but that no code path currently sends. */
  usedBy: string[];
  /** For the Templates tab preview and the dev-reference UI — not sent
   * anywhere; {{1}}/{{2}}/... match Meta's own template placeholder syntax. */
  sample: string;
};

export const WHATSAPP_TEMPLATES: Record<WhatsAppTemplateKey, WhatsAppTemplateDefinition> = {
  welcome_member: {
    name: "gym_member_welcome",
    language: "en",
    variableCount: 6,
    description: "Sent once, after a member's first membership is confirmed.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["First confirmed membership"],
    sample: "Hi {{member_name}}, welcome to {{gym_name}}! Member ID: {{member_id}} · Plan: {{plan_name}} · Joined: {{date_of_joining}} · Expires: {{expiry_date}}.",
  },
  membership_renewal: {
    name: "membership_renewal",
    language: "en",
    variableCount: 3,
    description: "Sent when a membership is renewed.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: [],
    sample: "Hi {{1}}, your membership at {{2}} has been renewed through {{3}}.",
  },
  membership_expiry: {
    name: "membership_expiry",
    language: "en",
    variableCount: 3,
    description: "Sent ahead of a membership's expiry date. Also used by bulk WhatsApp's \"Expiring Soon\" category — same message.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["Automatic expiry reminders (before-expiry ladder)", "Expiry Watch (manual send)", "Bulk Messages — Expiring Soon"],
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
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["Bulk Messages — Due"],
    sample: "Hi {{1}}, your membership at {{2}} is due for renewal. Please renew to continue your workouts.",
  },
  membership_expired: {
    name: "membership_expired",
    language: "en",
    variableCount: 3,
    description: "Bulk reminder for members whose membership has already expired.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["Automatic post-expiry notice", "Expiry Watch (manual send)", "Bulk Messages — Expired"],
    sample: "Hi {{1}}, your membership at {{2}} expired on {{3}}. Please renew to continue your workouts.",
  },
  // Sent on the expiry date itself (offset 0) — the day-after notice above is
  // `membership_expired`. Own-WABA fallback takes just the member and gym name.
  membership_expired_today: {
    name: "membership_expired_today",
    language: "en",
    variableCount: 2,
    description: "Sent automatically on the day a membership expires.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["Automatic expiry-day notice"],
    sample: "Hi {{1}}, your membership at {{2}} has expired today. Please contact the gym to renew.",
  },
  payment_success: {
    name: "payment_success",
    language: "en",
    variableCount: 3,
    description: "Sent after a payment is recorded as successful.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["Automatic payment receipt"],
    sample: "Hi {{1}}, we've received your payment of {{2}} at {{3}}. Thank you!",
  },
  payment_reminder: {
    name: "payment_reminder",
    language: "en",
    variableCount: 3,
    description: "Sent to nudge a member about a due or pending payment.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: [],
    sample: "Hi {{1}}, a payment of {{2}} is due for your membership at {{3}}.",
  },
  // The invoice for a product sale, sent as a PDF. Unlike every template above
  // it exists only on MyFitDesk's managed number: a PDF header can't be sent
  // through a gym's own template whose shape this app doesn't know.
  inventory_invoice: {
    name: "inventory_purchase_receipt",
    language: "en",
    variableCount: 2,
    description: "Sent after a product sale with the invoice attached as a PDF.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: ["Automatic product-sale invoice"],
    sample: "Hi, your invoice {{1}} is attached. Thank you for purchasing from {{2}}. We hope to see you again soon!",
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
