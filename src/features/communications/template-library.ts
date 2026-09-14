/**
 * A static, curated library of ready-to-use message templates — transcribed
 * from a competitor app's own "Select Template" screen (see
 * BULK-TEMPLATE-CATALOG.md at the repo root for the full source capture and
 * the build plan this file is Phase 1 of).
 *
 * Deliberately NOT a database table. Owner-editability was an open decision
 * (BULK-TEMPLATE-CATALOG.md's open question #3) never answered, and this
 * app's own existing patterns already have a precedent for "content the app
 * ships with, not per-org data" — `DEFAULT_BULK_MESSAGES` (./templates.ts)
 * and `WHATSAPP_TEMPLATES` (@/features/whatsapp/templates) are both plain
 * code, not rows. Following that precedent here avoids inventing a migration
 * and RLS policy before anyone has asked for per-org customization.
 *
 * Two of the seventeen templates seen in the source screenshots
 * (`B_sales_feature`, `Server Maintenance Notice`) were excluded — both had
 * an empty body, a 1-credit cost, and a description that was either an
 * internal product-announcement string or just the template's own title
 * restated, which reads as a dev/test artifact rather than real member
 * copy. See BULK-TEMPLATE-CATALOG.md's "Running observations" for the full
 * reasoning.
 *
 * Two changes from the source verbatim text, both deliberate:
 * - `<Member Name>` / the hardcoded demo gym name "OG Gym" became
 *   `{{member_name}}` / `{{gym_name}}` — placeholders this app can actually
 *   fill with the connected gym's real name, matching `renderBulkMessage`'s
 *   existing `{{...}}` convention (see ./templates.ts) rather than the
 *   source's `<...>` bracket style.
 * - Emoji were dropped from `gym_experience_feedback_survey` (the one
 *   template that had them) to match every other template in this app's
 *   plain-text tone — an explicit call, not an oversight (see
 *   BULK-TEMPLATE-CATALOG.md's "one template uses emoji" observation).
 *
 * `creditCost` is the source app's own reference pricing (1/2/5 credits per
 * person), kept for context — it is NOT a MyFitDesk price and nothing here
 * consumes MyFitDesk's own `whatsapp_credit_rates` (see
 * @/features/whatsapp/queue.ts) when a message is composed from this
 * library. See "Not wired to sending" below for why.
 */

export type LibraryTemplateCategory = "general" | "alerts" | "promotions" | "forms";

export const LIBRARY_CATEGORY_LABELS: Record<LibraryTemplateCategory, string> = {
  general: "General",
  alerts: "Alerts",
  promotions: "Promotions",
  forms: "Forms",
};

export const LIBRARY_CATEGORIES: readonly LibraryTemplateCategory[] = ["general", "alerts", "promotions", "forms"];

export type LibraryTemplate = {
  slug: string;
  category: LibraryTemplateCategory;
  name: string;
  description: string;
  /** `{{placeholder}}` tokens, filled by renderLibraryTemplate. Always
   * includes member_name/gym_name plus whatever is specific to this
   * template. */
  body: string;
  /** Every placeholder in `body` other than member_name/gym_name, in the
   * order they first appear — what the composer UI needs to ask for. */
  placeholders: string[];
  /** Reference credit cost from the source app — see file doc comment. */
  referenceCreditCost: number;
};

export const MESSAGE_TEMPLATE_LIBRARY: readonly LibraryTemplate[] = [
  {
    slug: "new_facility_equipment_alert",
    category: "general",
    name: "New Facility/Equipment Alert",
    description:
      "A positive and exciting message used to inform members about a newly introduced piece of equipment, feature, or service.",
    body: "Hi {{member_name}},\nGood news!\n\n{{gym_name}} has introduced new {{facility}} to improve your workouts.\n\nTeam {{gym_name}}\nVisit the gym and try it out now!",
    placeholders: ["facility"],
    referenceCreditCost: 5,
  },
  {
    slug: "fitness_challenge_announcement",
    category: "general",
    name: "Fitness Challenge Announcement",
    description:
      "A motivating message used to invite members to participate in an upcoming challenge or competition.",
    body: "Hi {{member_name}},\n\nJoin our {{challenge}} starting {{date}}.\nRegister at the reception.\n\nTeam {{gym_name}},\nExciting rewards await the winners!",
    placeholders: ["challenge", "date"],
    referenceCreditCost: 5,
  },
  {
    slug: "community_event",
    category: "general",
    name: "Community Event",
    description: "A warm and inviting message used to inform members about an upcoming hosted event or special session.",
    body: "Hi {{member_name}},\n\nWe are hosting {{event}} at {{gym_name}}.\nDate: {{date}}\n\nJoin us for a fun and energetic session!",
    placeholders: ["event", "date"],
    referenceCreditCost: 5,
  },
  {
    slug: "new_class_announcement",
    category: "general",
    name: "New Class Announcement",
    description: "A clean, informative message used to notify members about the launch of a new fitness class.",
    body: "Hi {{member_name}},\n\nWe are introducing a new class at {{gym_name}}\n\nClass: {{class_name}}\nTime: {{time}}\n\nBook your spot today.",
    placeholders: ["class_name", "time"],
    referenceCreditCost: 5,
  },
  {
    slug: "festival_wishes",
    category: "general",
    name: "Festival Wishes",
    description: "Personalized festival greetings, using the member's name, the gym's name, and the festival name.",
    body: "Hi {{member_name}},\n\nTeam {{gym_name}} wishes you and your family a very Happy {{festival_name}}.\nMay this occasion bring happiness, health, and positivity to your life.\n\nTeam {{gym_name}}\nStay fit, stay healthy!",
    placeholders: ["festival_name"],
    referenceCreditCost: 5,
  },
  {
    slug: "gym_closed",
    category: "alerts",
    name: "Gym Closed",
    description: "Notify members instantly when the gym is closed, with the reason filled in.",
    body: "Hi {{member_name}},\n\nDue to {{reason}}, {{gym_name}} will remain closed today.\nWe will inform you once the gym reopens.\n\nTeam {{gym_name}}.\nThank you for your cooperation.",
    placeholders: ["reason"],
    referenceCreditCost: 5,
  },
  {
    slug: "gym_closed_with_reopening_date",
    category: "alerts",
    name: "Gym Closed With Reopening Date",
    description: "Notify members about a temporary closure that has a known reopening date.",
    body: "Hi {{member_name}},\nPlease note that {{gym_name}} will remain closed on {{close_date}} due to {{reason}}.\nWe will resume regular operations from {{open_date}}.\nTeam {{gym_name}},\nThank you for your understanding.",
    placeholders: ["close_date", "reason", "open_date"],
    referenceCreditCost: 5,
  },
  {
    slug: "gym_timing_change",
    category: "alerts",
    name: "Gym Timing Change",
    description: "Inform members about updated operating hours.",
    body: "Hi {{member_name}},\n\nPlease note that the gym timings have changed.\n\nNew Timings: {{start_time}} to {{end_time}}\nEffective From: {{date}}\n\nTeam {{gym_name}}\nThank you for your understanding.",
    placeholders: ["start_time", "end_time", "date"],
    referenceCreditCost: 5,
  },
  {
    slug: "gym_timing_change_due_to_event",
    category: "alerts",
    name: "Gym Timing Change Due To Event",
    description: "Inform members about temporary hours changes caused by a specific event.",
    body: "Hi {{member_name}},\n\nDue to {{event_name}}, {{gym_name}} will operate with special timings.\n\nNew Timings: {{timings}}\n\nTeam {{gym_name}},\nThank you for your understanding.",
    placeholders: ["event_name", "timings"],
    referenceCreditCost: 2,
  },
  {
    slug: "important_notice",
    category: "alerts",
    name: "Important Notice",
    description: "A flexible message used to communicate any important announcement or update.",
    body: "Hi {{member_name}},\n\nImportant notice from {{gym_name}}:\n\n{{notice}}\n\nThank you,\nTeam {{gym_name}},\nPlease stay updated with further announcements.",
    placeholders: ["notice"],
    referenceCreditCost: 5,
  },
  {
    slug: "par_q_form_share",
    category: "forms",
    name: "PAR-Q Form Share",
    description: "Share a member's PAR-Q (health-screening) form link.",
    body: "Hello {{member_name}},\n\nPlease fill and sign your PAR-Q form for {{gym_name}} using this link: {{link}}\n\nThank you!",
    placeholders: ["link"],
    referenceCreditCost: 5,
  },
  {
    slug: "gym_experience_feedback_survey",
    category: "promotions",
    name: "Gym Experience Feedback Survey",
    description: "A personalized survey invitation asking members to complete a 1-minute feedback form.",
    body: "Dear {{member_name}},\n\nWe're improving your gym experience. Please take our 1-minute survey and share your feedback.\n\n{{tagline}}\nFill here: {{link}}\n\nThank you",
    placeholders: ["tagline", "link"],
    referenceCreditCost: 5,
  },
  {
    slug: "referral_discount",
    category: "promotions",
    name: "Referral Discount",
    description: "Encourage existing members to refer or invite their friends, benefiting both parties.",
    body: "Hi {{member_name}},\n\nInvite your friends to {{gym_name}} and both of you can enjoy {{offer_details}}.\n\nBring your workout partner today!",
    placeholders: ["offer_details"],
    referenceCreditCost: 5,
  },
  {
    slug: "discount_on_item",
    category: "promotions",
    name: "Discount On Item",
    description: "Promote a limited-time discount on a specific product or service the gym offers.",
    body: "Hi {{member_name}},\n\nSpecial discount on {{item_name}} at {{gym_name}}.\n\nOffer: {{offer_details}}\n\nLimited time only. Contact us now!",
    placeholders: ["item_name", "offer_details"],
    referenceCreditCost: 5,
  },
  {
    slug: "discount_for_special_occasion",
    category: "promotions",
    name: "Discount For Special Occasion",
    description: "Promote a special offer or deal tied to a specific occasion or celebration.",
    body: "Hi {{member_name}},\n\nCelebrate {{occasion}} with a special offer at {{gym_name}}.\n\n{{offer_details}}\n\nLimited time only! Contact us to know more.",
    placeholders: ["occasion", "offer_details"],
    referenceCreditCost: 5,
  },
];

const PLACEHOLDER_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Fills every `{{...}}` token in a library template's body with a real
 * value. Any token with no matching key in `values` is left as-is (rather
 * than blanked), so an unfilled placeholder stays visibly obvious in the
 * preview instead of silently vanishing. */
export function renderLibraryTemplate(body: string, values: Record<string, string>): string {
  return body.replace(PLACEHOLDER_RE, (match, key: string) => {
    const value = values[key];
    return value && value.trim().length > 0 ? value : match;
  });
}
