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

/**
 * This app has no live sync with Meta's own template-approval state (no
 * polling, no Graph API call to check status) — every template here is
 * assumed already created and approved by a human in the gym's WhatsApp
 * Manager, same assumption the rest of this module has always made
 * silently. Recorded explicitly now so the Templates tab can say so
 * honestly rather than either fabricating a live "Approved" check or
 * showing a stale "Pending" that was never true. If Meta ever rejects or
 * pauses a template, the first sign is a failed send (see errors.ts's
 * 132000/132001/132005/132015 mapping) — there is no earlier warning.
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
    name: "welcome_member",
    language: "en",
    variableCount: 2,
    description: "Sent when a new member joins.",
    category: "utility",
    approval: "assumed_approved",
    usedBy: [],
    sample: "Hi {{1}}, welcome to {{2}}! We're glad to have you.",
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
  payment_success: {
    name: "payment_success",
    language: "en",
    variableCount: 3,
    description: "Sent after a payment is recorded as successful.",
    category: "utility",
    approval: "assumed_approved",
    // No longer sent automatically (product decision, see
    // receipt-delivery.ts — a member's WhatsApp receipt was turned off, the
    // email receipt is the only channel now) and there is no manual send
    // path that goes through the Cloud API for it either — the Receipt
    // sheet's "Send to member" opens a wa.me deep link the owner sends
    // themselves, it never calls sendWhatsAppMessage with this template.
    usedBy: [],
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
