/**
 * Owner-provisioned staff/trainer logins (see dashboard/staff/actions.ts's
 * createStaffLogin) don't have a real email — Supabase Auth still needs a
 * unique identifier, so these accounts get a synthetic one built from an
 * owner-chosen username. Centralized here since both the creating action
 * and the sign-in form need the same mapping.
 */
const STAFF_LOGIN_DOMAIN = "staff.myfitdesk.internal";

const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._-]{1,30}[a-z0-9])?$/;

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

/** Internal identifiers support Auth but aren't contact addresses. */
export function contactLoginEmail(email: string | null | undefined): string | null {
  return email && !email.toLowerCase().endsWith(`@${STAFF_LOGIN_DOMAIN}`) ? email : null;
}
