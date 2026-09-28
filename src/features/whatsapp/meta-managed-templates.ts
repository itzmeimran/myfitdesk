import type { WhatsAppTemplateKey } from "@/features/whatsapp/templates";

/**
 * The Meta template mapping layer (Phase 3) — MyFitDesk internal template
 * key → real Meta template name → category → language → parameter format →
 * named-parameter list, for the templates that exist on MyFitDesk's OWN
 * managed WhatsApp Business Account (WABA id in `WHATSAPP_MANAGED_WABA_ID`,
 * see `src/core/config/server.ts` — never hard-coded here or anywhere else).
 *
 * This is NOT a second template library. `WHATSAPP_TEMPLATES`
 * (./templates.ts) stays the single registry of internal template keys and
 * is still what a gym's OWN connected WABA sends (a gym's own template
 * names/shapes are entirely up to that gym — this app has no way to know
 * them). This file only decorates the ONE internal key that has a confirmed
 * real counterpart on MyFitDesk's managed WABA (`membership_expiry` →
 * `membership_expiry_reminder`) and separately catalogues every other real
 * Meta template that exists on the managed WABA today, most of which have
 * no internal-template counterpart at all yet.
 *
 * `communications/template-library.ts` (the free-text bulk-message
 * composer, NOT wired to Cloud API sending — see its own doc comment) has
 * slugs that closely mirror most of the 15 non-expiry-reminder names below.
 * That is almost certainly not a coincidence — this catalogue's
 * `librarySlug` field cross-references it, WITHOUT duplicating or depending
 * on that file. Two names differ slightly from their closest library slug
 * (`special_occasion_discount` vs the library's `discount_for_special_occasion`;
 * `parq_form_share` vs the library's `par_q_form_share`) — left unmapped
 * rather than guessed, since a wrong slug reference would be worse than none.
 *
 * All 17 templates are `status: "approved"` — confirmed by the gym owner
 * that every template in this catalogue has cleared Meta review. Only
 * `membership_expiry_reminder` and `membership_payment_receipt` have a real
 * `WhatsAppTemplateKey` behind them (`internalKey` non-null) and real,
 * evidenced `namedParameters`; the other 15 keep `internalKey: null` and no
 * `namedParameters`, because this app still has no confirmed evidence of
 * the exact variable names/order Meta approved for each of them (their
 * `description` is quoted from the task spec purely as a human-readable
 * label, not a variable shape). That is a deliberate safety property, not
 * an oversight: `internalKey: null` means `findManagedMappingForInternalKey`
 * can never resolve one of these 15 for an actual send (see
 * `messaging-service.ts`), so marking them approved only changes what the
 * admin "template status" list shows — it cannot cause a send with an
 * unverified parameter shape. Fill in `namedParameters` and `internalKey`
 * for one of these only once its real approved variable names are
 * confirmed and it has a genuine internal template counterpart to send.
 */

export type ManagedTemplateStatus = "approved" | "pending";
export type ManagedTemplateCategory = "utility" | "marketing" | "authentication";
export type ManagedParameterFormat = "positional" | "named";

export type ManagedTemplateMapping = {
  /** The literal Meta template name — what actually gets sent to the Cloud
   * API's `template.name` field for a managed send. */
  metaTemplateName: string;
  metaCategory: ManagedTemplateCategory;
  /** Registry fallback used for display and when no live lookup is needed.
   * Managed sends read the approved template from Meta first and use its
   * actual language and parameter format. */
  metaLanguage: string;
  status: ManagedTemplateStatus;
  parameterFormat: ManagedParameterFormat;
  /** Ordered Meta variable names for a NAMED template. Only ever populated
   * for an `approved` entry with real evidence behind it. */
  namedParameters?: readonly string[];
  /** The existing internal `WhatsAppTemplateKey` (./templates.ts) this real
   * Meta template corresponds to, when one exists — null when this Meta
   * template has no internal-template counterpart yet (every pending one
   * today). */
  internalKey: WhatsAppTemplateKey | null;
  /** Cross-reference into communications/template-library.ts's slugs, only
   * when it's an exact match — see this file's top comment. */
  librarySlug?: string;
  /** Set when the approved template has an IMAGE header component — the
   * only shape this app currently builds an image for is the payment
   * receipt card (`src/features/whatsapp/payment-receipt-image.ts`,
   * `receipt-image-server.ts`). A narrow, literal marker rather than a
   * generic "fetch any image" flag on purpose: this is the one template in
   * the whole registry that needs one, and a generic mechanism would be
   * speculative for templates that don't exist yet. */
  headerImage?: "payment_receipt";
  /** One line, human-readable, for the admin "template status" list. */
  description: string;
};

export const MANAGED_TEMPLATE_CATALOG: readonly ManagedTemplateMapping[] = [
  {
    metaTemplateName: "membership_expiry_reminder",
    metaCategory: "utility",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    namedParameters: ["name", "plan_name", "gym_name", "date", "contact_gym_name"],
    internalKey: "membership_expiry",
    description: "Membership expiry reminder — approved, sends today.",
  },
  {
    // The registry records the previewed shape as a fallback. Dispatch reads
    // this approved template from Meta and uses the live language, parameter
    // format and body-variable contract before constructing the send.
    metaTemplateName: "membership_payment_receipt",
    metaCategory: "utility",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    namedParameters: [
      "name",
      "to_gym_name",
      "plan_name",
      "start_date",
      "end_date",
      "amount",
      "payment_method",
      "payment_date",
      "receipt_number",
      // The approved template uses the gym's name a second time, under a
      // DIFFERENT variable name, in its closing line ("Thank you for
      // choosing {{gym_name}}") — confirmed directly against the live
      // template body 2026-09-24. This 10th parameter was missing from this
      // list and from the send payload (payment-receipt-image.ts), which is
      // what caused every membership_payment_receipt send to fail with Meta
      // error 132018.
      "gym_name",
    ],
    headerImage: "payment_receipt",
    internalKey: "payment_success",
    description: "Payment receipt with the full receipt card as its header image — approved.",
  },
  {
    // Confirmed approved by the gym owner directly in WhatsApp Manager.
    // Note this template's date variable is `expired_on`, not `date` —
    // that's this template's own name for it, independent of the
    // before-expiry reminder's `date` above.
    // Same literal name as templates.ts's own WHATSAPP_TEMPLATES.membership_expired
    // (that one's a gym's-own-WABA fallback name, this one's the real Meta
    // template on MyFitDesk's managed WABA) — coincidental, not a conflict,
    // since the two are looked up through entirely separate maps and never
    // cross-referenced by name.
    //
    // Meta's own final classification is MARKETING, not utility — confirmed
    // directly from WhatsApp Manager's Templates list, the same "trust
    // Meta's own review over what a name/purpose suggests" call already made
    // for `gym_timing_change` below. A renewal nudge with a call to action
    // ("renew now") reads as promotional content to Meta's automated
    // reviewer even though it's a lifecycle notice, not a discount/offer —
    // this determines what Meta actually bills the conversation as and what
    // this app's own credit ledger (whatsapp_credit_rates) charges per send,
    // and marketing messages are also the category a recipient can opt out
    // of independently of utility/service messages. Do not change this back
    // to "utility" without re-confirming the template's live category in
    // WhatsApp Manager first.
    metaTemplateName: "membership_expired",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    namedParameters: ["name", "plan_name", "gym_name", "expired_on", "contact_gym_name"],
    internalKey: "membership_expired",
    description: "Membership expired notice — approved, sends today. Meta classifies this MARKETING, not utility.",
  },
  {
    metaTemplateName: "new_facility_equipment_alert",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "new_facility_equipment_alert",
    description: "New facility/equipment alert — approved.",
  },
  {
    metaTemplateName: "fitness_challenge_announcement",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "fitness_challenge_announcement",
    description: "Fitness challenge announcement — approved.",
  },
  {
    metaTemplateName: "community_event",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "community_event",
    description: "Community event — approved.",
  },
  {
    metaTemplateName: "new_class_announcement",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "new_class_announcement",
    description: "New class announcement — approved.",
  },
  {
    metaTemplateName: "festival_wishes",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "festival_wishes",
    description: "Festival wishes — approved.",
  },
  {
    metaTemplateName: "gym_closed",
    metaCategory: "utility",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "gym_closed",
    description: "Gym closed — approved.",
  },
  {
    metaTemplateName: "gym_closed_with_reopening_date",
    metaCategory: "utility",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "gym_closed_with_reopening_date",
    description: "Gym closed with reopening date — approved.",
  },
  {
    metaTemplateName: "gym_timing_change",
    // Meta's own final classification is MARKETING, despite the name
    // reading like an operational notice — confirmed explicitly by spec,
    // deliberately NOT assumed to be UTILITY.
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "gym_timing_change",
    description: "Gym timing change — approved. Meta classifies this MARKETING, not utility.",
  },
  {
    metaTemplateName: "gym_timing_change_due_to_event",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "gym_timing_change_due_to_event",
    description: "Gym timing change due to event — approved.",
  },
  {
    metaTemplateName: "important_notice",
    metaCategory: "utility",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "important_notice",
    description: "Important notice — approved.",
  },
  {
    metaTemplateName: "gym_experience_feedback_survey",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "gym_experience_feedback_survey",
    description: "Gym experience feedback survey — approved.",
  },
  {
    metaTemplateName: "referral_discount",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "referral_discount",
    description: "Referral discount — approved.",
  },
  {
    metaTemplateName: "discount_on_item",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    internalKey: null,
    librarySlug: "discount_on_item",
    description: "Discount on item — approved.",
  },
  {
    metaTemplateName: "special_occasion_discount",
    metaCategory: "marketing",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    // No exact-match library slug — closest is `discount_for_special_occasion`,
    // a different name, so deliberately not cross-referenced (see file
    // top comment).
    internalKey: null,
    description: "Special occasion discount — approved.",
  },
  {
    metaTemplateName: "parq_form_share",
    metaCategory: "utility",
    metaLanguage: "en",
    status: "approved",
    parameterFormat: "named",
    // No exact-match library slug — closest is `par_q_form_share`, a
    // different spelling, so deliberately not cross-referenced.
    internalKey: null,
    description: "PAR-Q form share — approved.",
  },
];

const BY_META_NAME = new Map(MANAGED_TEMPLATE_CATALOG.map((m) => [m.metaTemplateName, m]));
const BY_INTERNAL_KEY = new Map(
  MANAGED_TEMPLATE_CATALOG.filter((m) => m.internalKey !== null).map((m) => [m.internalKey as WhatsAppTemplateKey, m]),
);

/** The managed-WABA mapping for this app's internal template key, if one
 * exists (approved or pending) — the lookup every managed send starts from. */
export function findManagedMappingForInternalKey(key: WhatsAppTemplateKey): ManagedTemplateMapping | null {
  return BY_INTERNAL_KEY.get(key) ?? null;
}

export function findManagedMappingByMetaName(metaTemplateName: string): ManagedTemplateMapping | null {
  return BY_META_NAME.get(metaTemplateName) ?? null;
}

/** A managed send is only ever attempted for a mapping that is BOTH known
 * and Meta-approved — a pending or unmapped template must never reach the
 * Cloud API (spec: "Pending templates must NOT be treated as available for
 * production sending"). */
export function isManagedTemplateSendable(mapping: ManagedTemplateMapping | null): mapping is ManagedTemplateMapping {
  return mapping !== null && mapping.status === "approved";
}
