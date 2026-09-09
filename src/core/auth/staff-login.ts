/**
 * Owner-provisioned staff/trainer logins (see dashboard/staff/actions.ts's
 * createStaffLogin) don't have a real email — Supabase Auth still needs a
 * unique identifier, so these accounts get a synthetic one built from an
 * owner-chosen username. Centralized here since both the creating action
 * and the sign-in form need the same mapping.
 */
const STAFF_LOGIN_DOMAIN = "staff.myfitdesk.internal";

const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{1,30}[a-z0-9])?$/;

/**
 * The same rule as `USERNAME_PATTERN`, in the form an HTML `pattern`
 * attribute wants: unanchored (the attribute anchors it itself) and with the
 * hyphen escaped.
 *
 * The escape is load-bearing, not cosmetic. A `pattern` attribute is compiled
 * with the RegExp `v` flag, which — unlike `u` — rejects an unescaped literal
 * `-` at the end of a character class. An invalid pattern is not a validation
 * failure the user sees: the browser discards the constraint entirely and
 * logs a SyntaxError, so the field silently accepts anything.
 *
 * Kept next to `USERNAME_PATTERN` so the two can't drift: the input used to
 * allow uppercase and a leading/trailing dot that the server then rejected.
 * The optional group is spelled out rather than made optional, so this matches
 * 3-32 characters — the effective server rule once the schema's own
 * `.min(3)` is applied, not the 1-character minimum the regex alone allows.
 */
export const USERNAME_INPUT_PATTERN = "[a-z0-9][a-z0-9._\\-]{1,30}[a-z0-9]";

/** Human-readable form of the rule above, for a `title`/error hint. */
export const USERNAME_RULE_HINT =
  "3-32 characters: lowercase letters, numbers, dots, underscores or hyphens, starting and ending with a letter or number.";

export function isValidUsername(value: string): boolean {
  return USERNAME_PATTERN.test(value);
}

export function usernameToSyntheticEmail(username: string): string {
  return `${username.toLowerCase()}@${STAFF_LOGIN_DOMAIN}`;
}

/** The sign-in form accepts either a real email or a bare username — this
 * tells the two apart so `signIn` knows whether to expand it. */
export function isBareUsername(identifier: string): boolean {
  return !identifier.includes("@");
}
