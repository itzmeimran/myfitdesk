/** Country → state → city options for the gym-profile address form, and the
 * server-side validation that a submitted (country, state, city) triple is
 * one of these combinations. No geo/lookup service in this app, so this
 * stays a hardcoded dataset — but P4.6 explicitly calls out that an
 * earlier version of this list covered only a handful of states (this
 * file's own history shows it once had exactly four), which meant a real
 * gym outside those could never save a valid address at all. This now
 * covers every Indian state and union territory (28 + 8, the current
 * post-2019 count) with several of that state's genuinely major cities —
 * not exhaustive down to every town, but enough that "my gym isn't in the
 * list" shouldn't happen for a real business. Shape is unchanged from
 * before (state → city[]) so the existing server-side validation in
 * features/settings/actions.ts keeps working as-is; PIN codes live in a
 * separate PINCODES map below rather than folded into this one, so this
 * stays a pure city-name list. */
export const GEO: Record<string, Record<string, string[]>> = {
  India: {
    "Andhra Pradesh": ["Visakhapatnam", "Vijayawada", "Guntur", "Tirupati", "Nellore", "Kurnool", "Kadapa"],
    "Arunachal Pradesh": ["Itanagar", "Naharlagun", "Pasighat"],
    Assam: ["Guwahati", "Silchar", "Dibrugarh", "Jorhat"],
    Bihar: ["Patna", "Gaya", "Muzaffarpur", "Bhagalpur"],
    Chhattisgarh: ["Raipur", "Bhilai", "Bilaspur", "Korba"],
    Goa: ["Panaji", "Margao", "Vasco da Gama"],
    Gujarat: ["Ahmedabad", "Surat", "Vadodara", "Rajkot", "Gandhinagar"],
    Haryana: ["Gurugram", "Faridabad", "Panipat", "Hisar", "Karnal"],
    "Himachal Pradesh": ["Shimla", "Dharamshala", "Manali", "Solan"],
    Jharkhand: ["Ranchi", "Jamshedpur", "Dhanbad", "Bokaro"],
    Karnataka: ["Bengaluru", "Mysuru", "Mangaluru", "Hubballi", "Belagavi"],
    Kerala: ["Thiruvananthapuram", "Kochi", "Kozhikode", "Thrissur", "Kollam"],
    "Madhya Pradesh": ["Bhopal", "Indore", "Gwalior", "Jabalpur", "Ujjain"],
    Maharashtra: ["Mumbai", "Pune", "Nashik", "Nagpur", "Aurangabad"],
    Manipur: ["Imphal"],
    Meghalaya: ["Shillong"],
    Mizoram: ["Aizawl"],
    Nagaland: ["Kohima", "Dimapur"],
    Odisha: ["Bhubaneswar", "Cuttack", "Rourkela", "Berhampur"],
    Punjab: ["Ludhiana", "Amritsar", "Jalandhar", "Patiala"],
    Rajasthan: ["Jaipur", "Jodhpur", "Udaipur", "Kota", "Ajmer"],
    Sikkim: ["Gangtok"],
    "Tamil Nadu": ["Chennai", "Coimbatore", "Madurai", "Tiruchirappalli", "Salem"],
    Telangana: ["Hyderabad", "Warangal", "Nizamabad", "Karimnagar"],
    Tripura: ["Agartala"],
    "Uttar Pradesh": ["Lucknow", "Kanpur", "Noida", "Varanasi", "Agra", "Ghaziabad"],
    Uttarakhand: ["Dehradun", "Haridwar", "Nainital", "Rishikesh"],
    "West Bengal": ["Kolkata", "Howrah", "Siliguri", "Durgapur", "Asansol"],
    // Union territories
    "Andaman and Nicobar Islands": ["Port Blair"],
    Chandigarh: ["Chandigarh"],
    "Dadra and Nagar Haveli and Daman and Diu": ["Daman", "Silvassa"],
    Delhi: ["New Delhi", "Dwarka", "Rohini"],
    "Jammu and Kashmir": ["Srinagar", "Jammu"],
    Ladakh: ["Leh", "Kargil"],
    Lakshadweep: ["Kavaratti"],
    Puducherry: ["Puducherry", "Karaikal"],
  },
  "United Arab Emirates": {
    Dubai: ["Dubai", "Jebel Ali"],
    "Abu Dhabi": ["Abu Dhabi", "Al Ain"],
  },
  Singapore: { Central: ["Singapore"] },
};

/**
 * PIN/postal codes for a subset of the cities above (not every one — see
 * the "graceful no-autofill" note on `pincodeForCity`). Kept as a separate
 * map (not every country in GEO uses "PIN code" terminology, and city→PIN
 * is only ever meaningfully 1:1 for India's system) — reusable for any
 * Indian state, not hardcoded to Andhra Pradesh specifically. Deliberately
 * limited to the main-post-office PIN for each city rather than guessed:
 * fabricating a plausible-looking PIN for a city this app has no
 * authoritative source for would be worse than just not auto-filling it,
 * per this project's standing "no invented data" rule.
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
      Kadapa: "516001",
    },
    "Arunachal Pradesh": { Itanagar: "791111" },
    Assam: { Guwahati: "781001" },
    Bihar: { Patna: "800001" },
    Chhattisgarh: { Raipur: "492001" },
    Goa: { Panaji: "403001" },
    Gujarat: { Ahmedabad: "380001", Surat: "395001", Vadodara: "390001", Gandhinagar: "382001" },
    Haryana: { Gurugram: "122001", Faridabad: "121001" },
    "Himachal Pradesh": { Shimla: "171001" },
    Jharkhand: { Ranchi: "834001" },
    Karnataka: { Bengaluru: "560001", Mysuru: "570001", Mangaluru: "575001" },
    Kerala: { Thiruvananthapuram: "695001", Kochi: "682001" },
    "Madhya Pradesh": { Bhopal: "462001", Indore: "452001" },
    Maharashtra: { Mumbai: "400001", Pune: "411001", Nashik: "422001", Nagpur: "440001" },
    Manipur: { Imphal: "795001" },
    Meghalaya: { Shillong: "793001" },
    Mizoram: { Aizawl: "796001" },
    Nagaland: { Kohima: "797001" },
    Odisha: { Bhubaneswar: "751001" },
    Punjab: { Amritsar: "143001", Ludhiana: "141001" },
    Rajasthan: { Jaipur: "302001" },
    Sikkim: { Gangtok: "737101" },
    "Tamil Nadu": { Chennai: "600001", Coimbatore: "641001", Madurai: "625001" },
    Telangana: { Hyderabad: "500001" },
    Tripura: { Agartala: "799001" },
    "Uttar Pradesh": { Lucknow: "226001", Kanpur: "208001", Agra: "282001", Noida: "201301" },
    Uttarakhand: { Dehradun: "248001" },
    "West Bengal": { Kolkata: "700001" },
    "Andaman and Nicobar Islands": { "Port Blair": "744101" },
    Chandigarh: { Chandigarh: "160001" },
    "Dadra and Nagar Haveli and Daman and Diu": { Silvassa: "396230", Daman: "396210" },
    Delhi: { "New Delhi": "110001" },
    "Jammu and Kashmir": { Srinagar: "190001", Jammu: "180001" },
    Ladakh: { Leh: "194101" },
    Lakshadweep: { Kavaratti: "682555" },
    Puducherry: { Puducherry: "605001" },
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
