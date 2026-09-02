import type { Database } from "@/core/db/database.types";

/** Kept as one union, derived from the DB check constraint (migration
 * 0007) rather than redeclared, so the two can't drift. */
export type EmailType = Database["public"]["Tables"]["email_log"]["Row"]["email_type"];

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};
