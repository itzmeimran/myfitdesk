/** Country → state → city options for the gym-profile address form, and the
 * server-side validation that a submitted (country, state, city) triple is
 * one of these combinations. Small and hardcoded on purpose — there's no
 * geo/lookup service in this app, and the gym-profile address doesn't need
 * one. Mirrors the set used in the original design mockup. */
export const GEO: Record<string, Record<string, string[]>> = {
  India: {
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

export function statesFor(country: string): string[] {
  return Object.keys(GEO[country] ?? {});
}

export function citiesFor(country: string, state: string): string[] {
  return GEO[country]?.[state] ?? [];
}
