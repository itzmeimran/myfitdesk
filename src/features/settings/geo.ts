/** Country → state → city options for the gym-profile address form, and the
 * server-side validation that a submitted (country, state, city) triple is
 * one of these combinations. Small and hardcoded on purpose — there's no
 * geo/lookup service in this app, and the gym-profile address doesn't need
 * one. Mirrors the set used in the original design mockup. Shape is
 * unchanged from before (state → city[]) so the existing server-side
 * validation in features/settings/actions.ts keeps working as-is; PIN
 * codes live in a separate PINCODES map below rather than folded into this
 * one, so this stays a pure city-name list. */
export const GEO: Record<string, Record<string, string[]>> = {
  India: {
    "Andhra Pradesh": ["Visakhapatnam", "Vijayawada", "Guntur", "Tirupati", "Nellore", "Kurnool"],
    Karnataka: ["Bengaluru", "Mysuru", "Mangaluru"],
    Maharashtra: ["Mumbai", "Pune", "Nashik"],
    "Tamil Nadu": ["Chennai", "Coimbatore", "Madurai"],
  },
  "United Arab Emirates": {
    Dubai: ["Dubai", "Jebel Ali"],
    "Abu Dhabi": ["Abu Dhabi", "Al Ain"],
  },
  Singapore: { Central: ["Singapore"] },
};

/**
 * PIN/postal codes for the same cities, kept as a separate map (not every
 * country in GEO uses "PIN code" terminology, and city→PIN is only ever
 * meaningfully 1:1 for India's system) — reusable for any Indian state
 * added to GEO later, not hardcoded to Andhra Pradesh specifically.
 */
const PINCODES: Record<string, Record<string, Record<string, string>>> = {
  India: {
    "Andhra Pradesh": {
      Visakhapatnam: "530001",
      Vijayawada: "520001",
      Guntur: "522001",
      Tirupati: "517501",
      Nellore: "524001",
      Kurnool: "518001",
    },
    Karnataka: {
      Bengaluru: "560001",
      Mysuru: "570001",
      Mangaluru: "575001",
    },
    Maharashtra: {
      Mumbai: "400001",
      Pune: "411001",
      Nashik: "422001",
    },
    "Tamil Nadu": {
      Chennai: "600001",
      Coimbatore: "641001",
      Madurai: "625001",
    },
  },
};

export function statesFor(country: string): string[] {
  return Object.keys(GEO[country] ?? {});
}

export function citiesFor(country: string, state: string): string[] {
  return GEO[country]?.[state] ?? [];
}

/** Auto-fill target for "State → City selected, populate PIN" — returns
 * null when this city isn't in the codified PIN list (still a valid
 * address, just not auto-fillable) rather than guessing. */
export function pincodeForCity(country: string, state: string, city: string): string | null {
  return PINCODES[country]?.[state]?.[city] ?? null;
}

/** Reverse lookup for "PIN entered → populate State + City" — only
 * resolves when the PIN unambiguously matches exactly one codified
 * (state, city), matching the "single unambiguous match" requirement.
 * Only India uses this 6-digit PIN system in this dataset. */
export function stateCityForPincode(country: string, pincode: string): { state: string; city: string } | null {
  const states = PINCODES[country];
  if (!states) return null;

  let match: { state: string; city: string } | null = null;
  for (const [state, cities] of Object.entries(states)) {
    for (const [city, code] of Object.entries(cities)) {
      if (code === pincode) {
        if (match) return null; // ambiguous — more than one match, don't guess
        match = { state, city };
      }
    }
  }
  return match;
}

/** Basic Indian PIN code format check (6 digits, first digit 1-9) — used
 * to give a clear "not a valid PIN" error independent of whether it's in
 * the small codified list above. */
export function isValidIndianPincode(pincode: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pincode);
}
