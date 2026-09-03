import { z } from "zod";

/**
 * The single source of truth for "is this a valid member" — shared by the
 * manual Add Member flow (createMember, features/members/actions.ts) and
 * CSV bulk import (bulkImportMembers, features/members/bulk-import-actions.ts)
 * so an imported row is held to exactly the same bar as one typed by hand.
 * Lives outside any "use server" file since a plain exported value (not an
 * async function) isn't allowed there.
 */
export const createMemberSchema = z.object({
  firstName: z.string().trim().min(1, "Enter a first name."),
  lastName: z.string().trim().optional(),
  phone: z.string().trim().min(1, "Enter a mobile number."),
  email: z.string().trim().email("Enter a valid email.").optional().or(z.literal("")),
  branchId: z.string().uuid().nullish(),
});
