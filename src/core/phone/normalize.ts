import { parsePhoneNumberFromString } from "libphonenumber-js";

/** Normalizes to E.164. Returns null if the number isn't valid for the given default region. */
export function toE164(raw: string, defaultCountry: "IN" = "IN"): string | null {
  const parsed = parsePhoneNumberFromString(raw, defaultCountry);
  return parsed?.isValid() ? parsed.number : null;
}
