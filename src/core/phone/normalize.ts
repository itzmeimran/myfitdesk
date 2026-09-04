import { parsePhoneNumberFromString } from "libphonenumber-js";

/** Normalizes to E.164. Returns null if the number isn't valid for the given default region. */
export function toE164(raw: string, defaultCountry: "IN" = "IN"): string | null {
  const parsed = parsePhoneNumberFromString(raw, defaultCountry);
  return parsed?.isValid() ? parsed.number : null;
}

/** Renders an already-E.164 number for display (e.g. "+91 63028 64200")
 * instead of the raw digit string. Falls back to the raw value if it can't
 * be parsed — a stored number should always be valid E.164, but this is
 * display code, not a validator, so it never throws. */
export function formatE164ForDisplay(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  return parsed?.isValid() ? parsed.formatInternational() : e164;
}
