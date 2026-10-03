"use client";
import { TimePicker } from "@/components/TimePicker";


import { useActionState, useState } from "react";
import { updateGymProfile, type UpdateGymProfileState } from "@/features/settings/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { SaveIcon } from "@/core/ui/icons";
import { Select } from "@/components/Select";
import { PasswordField } from "@/components/PasswordField";
import { SearchableSelect } from "@/components/SearchableSelect";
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
  currency,
  contactPhone,
  ownerLoginPhone,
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
  ownerLoginPhone: string | null;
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
  const [phone, setPhone] = useState((contactPhone ?? "").replace(/\D/g, "").slice(-10));
  const loginPhoneChanged = phone.length === 10 && phone !== (ownerLoginPhone ?? "").replace(/\D/g, "").slice(-10);

  // Gym identity fields are collected once (at onboarding) and locked
  // afterward — organizations_lock_identity_fields (a database trigger) is
  // what actually enforces this; these render read-only so the form never
  // even submits an input for one that's already set, matching the
  // server's own "present means first-time set" assumption
  // (updateGymProfile). A gym that onboarded before this feature existed
  // still has these columns null and can fill them in once, right here.
  const addressLocked = Boolean(address);
  const geoLocked = Boolean(country && state && city && postalCode);
  const lockedNote = (
    <a href="mailto:support@myfitdesk.app?subject=Gym%20details%20correction" className="text-[12px] text-accent underline underline-offset-2">Set during onboarding · Request correction</a>
  );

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

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2">

      <div className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Gym name</span>
        <p className={`${inputClass(false)} text-mute2`}>{name}</p>
        {lockedNote}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Timezone
          </span>
          <span className="py-2.5 text-[13px]">Indian Standard Time (IST) · UTC+05:30</span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Currency
          </span>
          <input
            name="currency"
            defaultValue={currency}
            readOnly
            aria-readonly="true"
            required
            maxLength={3}
            className={`${inputClass(!!errors.currency)} uppercase text-mute2`}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Opens at</span>
          <TimePicker name="opensAt"
defaultValue={opensAt ?? ""}
ariaLabel={"opensAt"} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Closes at</span>
          <TimePicker name="closesAt"
defaultValue={closesAt ?? ""}
ariaLabel={"closesAt"} />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Contact number</span>
        <PhoneInputIN
          name="contactPhone"
          defaultValue={contactPhone ?? ""}
          value={phone}
          onChange={setPhone}
          prefixClassName={`flex flex-shrink-0 items-center border-[1.5px] border-r-0 px-3 text-[13px] font-bold text-mute2 ${
            errors.contactPhone ? "border-accent" : "border-line"
          } bg-sand`}
          inputClassName={inputClass(!!errors.contactPhone)}
        />
        {errors.contactPhone ? (
          <span className="text-[10px] font-semibold text-accent">{errors.contactPhone}</span>
        ) : (
          <span className="text-[12px] leading-relaxed text-mute">Changing this number also changes your WhatsApp sign-in number. Clearing the gym contact leaves your sign-in number unchanged.</span>
        )}
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">Email</span>
        {/* Always the signed-in owner's own account (sign-in) email, never
            a separately-typed business address — read-only, not merely
            disabled: a `disabled` input is excluded from form submission
            entirely, which would fail `contactEmail`'s required-field
            validation on every save of any *other* field on this form.
            `readOnly` keeps it in the submitted FormData (so every save
            re-confirms `organizations.contact_email` stays this account's
            email) while blocking any edit. */}
        <input
          type="email"
          name="contactEmail"
          value={contactEmail ?? ""}
          readOnly
          required
          aria-readonly="true"
          className={`${inputClass(!!errors.contactEmail)} cursor-not-allowed text-mute2`}
        />
        <span className="text-[10px] text-mute">The email you signed in with — this can&apos;t be changed here.</span>
        {errors.contactEmail ? (
          <span className="text-[10px] font-semibold text-accent">{errors.contactEmail}</span>
        ) : null}
      </label>

      <div className="flex flex-col gap-1.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
          Street address
          {addressLocked ? null : <RequiredMark />}
        </span>
        {addressLocked ? (
          <>
            <p className={`${inputClass(false)} whitespace-pre-line text-mute2`}>{address}</p>
            {lockedNote}
          </>
        ) : (
          <>
            <textarea
              name="address"
              rows={2}
              defaultValue={address ?? ""}
              placeholder="2nd Floor, 100 Ft Road, Indiranagar"
              required
              className={`${inputClass(!!errors.address)} resize-none leading-relaxed`}
            />
            {errors.address ? <span className="text-[10px] font-semibold text-accent">{errors.address}</span> : null}
          </>
        )}
      </div>

      {geoLocked ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
            Country / state / city / postal code
          </span>
          <p className={`${inputClass(false)} text-mute2`}>
            {city}, {state}, {country} · {postalCode}
          </p>
          {lockedNote}
        </div>
      ) : (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
              Country
              <RequiredMark />
            </span>
            <Select
              name="country"
              aria-label="Country"
              placeholder="Select country"
              options={Object.keys(GEO).map((c) => ({ value: c, label: c }))}
              value={selectedCountry}
              onChange={(value) => {
                setSelectedCountry(value);
                setSelectedState("");
                setSelectedCity("");
              }}
              required
              className={inputClass(!!errors.country)}
            />
            {errors.country ? <span className="text-[10px] font-semibold text-accent">{errors.country}</span> : null}
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1.5">
              <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute">
                State
                <RequiredMark />
              </span>
              <Select
                name="state"
                aria-label="State"
                placeholder="Select state"
                options={statesFor(selectedCountry).map((s) => ({ value: s, label: s }))}
                value={selectedState}
                onChange={(value) => {
                  setSelectedState(value);
                  setSelectedCity("");
                }}
                disabled={!selectedCountry}
                required
                className={`${inputClass(!!errors.state)} disabled:opacity-50`}
              />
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
              <SearchableSelect
                name="city"
                aria-label="City"
                allowCustomValue
                options={citiesFor(selectedCountry, selectedState).map((c) => ({ value: c, label: c }))}
                value={selectedCity}
                onChange={handleCityChange}
                disabled={!selectedState}
                required
                placeholder={selectedState ? "Choose or enter city" : "Select a state first"}
                searchPlaceholder="Search or enter your city"
                className={`${inputClass(!!errors.city)} disabled:opacity-50`}
              />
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
        </>
      )}

      </div>

      {loginPhoneChanged ? (
        <label className="flex flex-col gap-2 border-[1.5px] border-line p-3">
          <span className="text-[12px] font-bold">Confirm your sign-in number change</span>
          <p className="text-[12px] leading-relaxed text-mute">Enter your current password before saving the new number.</p>
          <PasswordField name="currentPassword" label="Current password" required autoComplete="current-password" className={inputClass(!!errors.currentPassword)} />
          {errors.currentPassword ? <span role="alert" className="text-[12px] text-accent">{errors.currentPassword}</span> : null}
        </label>
      ) : null}
      {formState.ok && !pending ? <p role="status" className="text-[12px] font-bold text-positive">Gym profile saved.</p> : null}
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
