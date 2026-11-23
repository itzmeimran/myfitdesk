import { z } from "zod";
import { MAX, emailField, lineField, nameField, phoneField } from "@/core/validation/limits";

/**
 * The single source of truth for "is this a valid member" — shared by the
 * manual Add Member flow (createMember, features/members/actions.ts) and
 * CSV bulk import (bulkImportMembers, features/members/bulk-import-actions.ts)
 * so an imported row is held to exactly the same bar as one typed by hand.
 * Lives outside any "use server" file since a plain exported value (not an
 * async function) isn't allowed there.
 */
export const createMemberSchema = z.object({
  firstName: nameField("Enter a first name."),
  // nullish: a client that omits a blank field sends null via formData.get().
  lastName: lineField(MAX.name).nullish(),
  phone: phoneField("Enter a mobile number."),
  email: emailField().nullish().or(z.literal("")),
  branchId: z.string().uuid().nullish(),
  // Optional — collected when given, never required (no existing business
  // rule needs it to gate anything).
  gender: z.enum(["male", "female"]).nullish(),
});

/** Legacy explicit opt-out field. Migration 0172 separates `unknown` from
 * recorded permission; `whatsapp_opt_out = false` must never be described
 * as affirmative consent. */
export const whatsappOptOutField = z.boolean().optional();
