"use client";

import { useActionState, useState } from "react";
import { updateGymProfile, type UpdateGymProfileState } from "@/features/settings/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SaveIcon } from "@/core/ui/icons";
import {
  GEO,
  statesFor,
  citiesFor,
  pincodeForCity,
  stateCityForPincode,
  isValidIndianPincode,
} from "@/features/settings/geo";

const initialState: UpdateGymProfileState = { fieldErrors: {}, formError: null };

const inputClass = (hasError: boolean) =>
  `border-[1.5px] px-3 py-2.5 text-[13px] font-body outline-none focus:border-ink ${
    hasError ? "border-accent" : "border-line"
  } bg-paper text-ink`;

export function GymProfileForm({
  name,
  timezone,
  currency,
  contactPhone,
  contactEmail,
  opensAt,
  closesAt,
  address,
  country,
  state,
  city,
  postalCode,
}: {
  name: string;
  timezone: string;
  currency: string;
  contactPhone: string | null;
  contactEmail: string | null;
  opensAt: string | null;
  closesAt: string | null;
  address: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  postalCode: string | null;
}) {
  const [formState, formAction, pending] = useActionState(updateGymProfile, initialState);
  // Defaults to India per requirement #17 when this org has no country set yet.
  const [selectedCountry, setSelectedCountry] = useState(country ?? "India");
  const [selectedState, setSelectedState] = useState(state ?? "");
  const [selectedCity, setSelectedCity] = useState(city ?? "");
  const [pincode, setPincode] = useState(postalCode ?? "");
  const errors = formState.fieldErrors;

  function handleCityChange(nextCity: string) {
    setSelectedCity(nextCity);
    const autoPin = pincodeForCity(selectedCountry, selectedState, nextCity);
    if (autoPin) setPincode(autoPin);
  }

  function handlePincodeChange(nextPincode: string) {
    const digitsOnly = nextPincode.replace(/\D/g, "").slice(0, 6);
    setPincode(digitsOnly);
    if (selectedCountry === "India" && digitsOnly.length === 6) {
      const match = stateCityForPincode(selectedCountry, digitsOnly);
      if (match) {
        setSelectedState(match.state);
        setSelectedCity(match.city);
      }
    }
  }

  return (
    <form action={formAction} className="flex flex-col gap-3 border-[1.5px] border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Gym profile
      </span>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Gym name
          <RequiredMark />
        </span>
        <input
          name="name"
          // `key` is load-bearing: React resets an uncontrolled field once a
          // form Action completes, so re-keying on the echoed submission is
          // what puts the owner's own text back after a rejected save.
          key={`name:${formState.values?.name ?? name}`}
          defaultValue={formState.values?.name ?? name}
          required
          className={inputClass(!!errors.name)}
        />
        {errors.name ? <span className="text-[10px] font-semibold text-accent">{errors.name}</span> : null}
      </label>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Timezone
            <RequiredMark />
          </span>
          <input name="timezone" key={`timezone:${formState.values?.timezone ?? timezone}`} defaultValue={formState.values?.timezone ?? timezone} required className={inputClass(!!errors.timezone)} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Currency
            <RequiredMark />
          </span>
          <input
            name="currency"
            key={`currency:${formState.values?.currency ?? currency}`}
            defaultValue={formState.values?.currency ?? currency}
            required
            maxLength={3}
            className={`${inputClass(!!errors.currency)} uppercase`}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Opens at</span>
          <input type="time" name="opensAt" key={`opensAt:${formState.values?.opensAt ?? opensAt ?? ""}`} defaultValue={formState.values?.opensAt ?? opensAt ?? ""} className={inputClass(false)} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Closes at</span>
          <input type="time" name="closesAt" key={`closesAt:${formState.values?.closesAt ?? closesAt ?? ""}`} defaultValue={formState.values?.closesAt ?? closesAt ?? ""} className={inputClass(false)} />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Contact number</span>
        <PhoneInputIN
          name="contactPhone"
          key={`contactPhone:${formState.values?.contactPhone ?? contactPhone ?? ""}`}
          defaultValue={formState.values?.contactPhone ?? contactPhone ?? ""}
          prefixClassName={`flex flex-shrink-0 items-center border-[1.5px] border-r-0 px-3 text-[13px] font-bold text-mute2 ${
            errors.contactPhone ? "border-accent" : "border-line"
          } bg-sand`}
          inputClassName={inputClass(!!errors.contactPhone)}
        />
        {errors.contactPhone ? (
          <span className="text-[10px] font-semibold text-accent">{errors.contactPhone}</span>
        ) : null}
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Email
          <RequiredMark />
        </span>
        <input
          type="email"
          name="contactEmail"
          key={`contactEmail:${formState.values?.contactEmail ?? contactEmail ?? ""}`}
          defaultValue={formState.values?.contactEmail ?? contactEmail ?? ""}
          required
          className={inputClass(!!errors.contactEmail)}
        />
        {errors.contactEmail ? (
          <span className="text-[10px] font-semibold text-accent">{errors.contactEmail}</span>
        ) : null}
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Street address
          <RequiredMark />
        </span>
        <textarea
          name="address"
          rows={2}
          key={`address:${formState.values?.address ?? address ?? ""}`}
          defaultValue={formState.values?.address ?? address ?? ""}
          placeholder="2nd Floor, 100 Ft Road, Indiranagar"
          required
          className={`${inputClass(!!errors.address)} resize-none leading-relaxed`}
        />
        {errors.address ? <span className="text-[10px] font-semibold text-accent">{errors.address}</span> : null}
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Country
          <RequiredMark />
        </span>
        <select
          name="country"
          value={selectedCountry}
          onChange={(e) => {
            setSelectedCountry(e.target.value);
            setSelectedState("");
            setSelectedCity("");
          }}
          required
          className={inputClass(!!errors.country)}
        >
          <option value="">Select country</option>
          {Object.keys(GEO).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        {errors.country ? <span className="text-[10px] font-semibold text-accent">{errors.country}</span> : null}
      </label>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            State
            <RequiredMark />
          </span>
          <select
            name="state"
            value={selectedState}
            onChange={(e) => {
              setSelectedState(e.target.value);
              setSelectedCity("");
            }}
            disabled={!selectedCountry}
            required
            className={`${inputClass(!!errors.state)} disabled:opacity-50`}
          >
            <option value="">Select state</option>
            {statesFor(selectedCountry).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {errors.state ? <span className="text-[10px] font-semibold text-accent">{errors.state}</span> : null}
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            City
            <RequiredMark />
          </span>
          {/* P4.6: free text with suggestions, not a closed <select> — a
              state has a genuinely fixed, enumerable set of divisions, but
              a city list can never be exhaustive. The old strict dropdown
              meant a real gym in any town not on that short curated list
              (i.e. almost anywhere outside a handful of major cities)
              could not save a valid address at all. `citiesFor()` still
              feeds the datalist for convenience/autofill, but any typed
              value is accepted — see the matching relaxation server-side
              in updateGymProfile. */}
          <input
            name="city"
            list="city-options"
            value={selectedCity}
            onChange={(e) => handleCityChange(e.target.value)}
            disabled={!selectedState}
            required
            placeholder={selectedState ? "e.g. Kadapa" : "Select a state first"}
            className={`${inputClass(!!errors.city)} disabled:opacity-50`}
          />
          <datalist id="city-options">
            {citiesFor(selectedCountry, selectedState).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          {errors.city ? <span className="text-[10px] font-semibold text-accent">{errors.city}</span> : null}
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Postal code
          <RequiredMark />
        </span>
        <input
          name="postalCode"
          value={pincode}
          onChange={(e) => handlePincodeChange(e.target.value)}
          inputMode="numeric"
          maxLength={6}
          placeholder="560038"
          required
          className={`${inputClass(!!errors.postalCode || (pincode.length === 6 && !isValidIndianPincode(pincode)))} tracking-[0.08em]`}
        />
        {errors.postalCode ? (
          <span className="text-[10px] font-semibold text-accent">{errors.postalCode}</span>
        ) : pincode.length === 6 && !isValidIndianPincode(pincode) && selectedCountry === "India" ? (
          <span className="text-[10px] font-semibold text-accent">That doesn&apos;t look like a valid PIN code.</span>
        ) : null}
      </label>

      {formState.formError ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {formState.formError}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center mt-0.5 border-[1.5px] border-ink bg-ink py-2.5 text-[12px] font-bold uppercase tracking-[0.12em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save profile"}
        </ButtonLabel>
      </button>
    </form>
  );
}
