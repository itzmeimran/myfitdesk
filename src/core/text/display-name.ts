/**
 * A person's display name where one might not be on file — pre-existing
 * accounts created before staff_memberships had first_name/last_name
 * columns, or a staff member invited before name capture existed on that
 * flow. Falls back to deriving something readable from the email's local
 * part rather than showing a raw address or fabricating a name.
 */
export function displayName(person: { firstName: string | null; lastName: string | null; email?: string | null }): string {
  const fullName = [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
  if (fullName) return fullName;
  if (!person.email) return "there";
  return person.email
    .split("@")[0]
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Two-letter avatar badge — from initials when a real name is on file,
 * otherwise the same email-derived fallback `displayName` uses. */
export function initialsFor(person: { firstName: string | null; lastName: string | null; email?: string | null }): string {
  if (person.firstName) {
    return `${person.firstName[0]}${person.lastName?.[0] ?? ""}`.toUpperCase();
  }
  return (person.email ?? "??").slice(0, 2).toUpperCase();
}

/**
 * The person's actual name, or null — never a guess.
 *
 * `displayName` deliberately always returns *something*, which is right for
 * greeting the signed-in user. It is wrong on a document another person
 * reads: its email fallback printed logins like "Ikik790" as the "Collected
 * by" line on customer-facing receipts. Since migration 0052 a non-owner
 * cannot read a colleague's email at all (audit M-15), so that fallback has
 * nothing to work from anyway — this makes the absence explicit instead,
 * and the receipt simply omits the row.
 */
export function realName(person: { firstName: string | null; lastName: string | null }): string | null {
  const full = [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
  return full || null;
}
