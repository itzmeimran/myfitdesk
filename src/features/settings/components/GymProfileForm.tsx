"use client";

import { Button } from "@/components/Button";
import { useActionState, useState } from "react";
import { updateGymProfile, type UpdateGymProfileState } from "@/features/settings/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { RequiredMark } from "@/components/RequiredMark";
import { SaveIcon } from "@/core/ui/icons";
import { Select } from "@/components/Select";
import { TimePicker } from "@/components/TimePicker";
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
import { MAX } from "@/core/validation/limits";
import { errorBox, fieldHint, fieldInput, fieldLabel, fieldTextarea, okText } from "./styles";

const initialState: UpdateGymProfileState = { fieldErrors: {}, formError: null };

const inputClass = fieldInput;
const value = "text-[15px] text-ink [text-wrap:pretty]";
const field = "flex min-w-0 flex-col gap-1";
/** Auto-fit so the same markup is one column on a phone and two or more on a
 * wider screen, with no breakpoint to maintain. */
const grid = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-x-6 gap-y-4";

export function GymProfileForm({
  gymCode,
  name,
  tagline,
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
  gymCode: string;
  name: string;
  tagline: string | null;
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
  const [taglineValue, setTaglineValue] = useState(tagline ?? "");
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

  const fullAddress = [address, geoLocked ? `${city}, ${state}, ${country} · ${postalCode}` : null]
    .filter(Boolean)
    .join("\n");

  return (
    <form action={formAction} className="flex flex-col gap-6">
      {/* Locked identity details — set during onboarding. */}
      <div className={grid}>
        <div className={`${field} col-span-full`}>
          <span className={fieldLabel}>Gym name</span>
          <span className={value}>{name}</span>
        </div>
        {/* Unlike the name, the tagline stays editable: it's how an owner
            separates "Unisex Gym • Fully Air-Conditioned" from the name
            itself on receipts and invoices. */}
        <label className={`${field} col-span-full`}>
          <span className="flex items-baseline justify-between gap-3">
            <span className={fieldLabel}>Gym Tagline (Optional)</span>
            <span
              className={`text-[12px] tabular-nums ${taglineValue.length >= MAX.tagline ? "text-accent" : "text-mute"}`}
              aria-hidden="true"
            >
              {taglineValue.length}/{MAX.tagline}
            </span>
          </span>
          <input
            name="tagline"
            value={taglineValue}
            onChange={(event) => setTaglineValue(event.target.value)}
            maxLength={MAX.tagline}
            placeholder="e.g. Unisex Gym • Fully Air-Conditioned"
            autoComplete="off"
            aria-invalid={errors.tagline ? true : undefined}
            aria-describedby="gym-tagline-hint"
            className={inputClass(!!errors.tagline)}
          />
          <span id="gym-tagline-hint" className={fieldHint}>
            A short description or slogan displayed below your gym name on receipts and invoices.
          </span>
          {errors.tagline ? <span className="text-[13px] font-semibold text-accent">{errors.tagline}</span> : null}
        </label>
        <div className={field}>
          <span className={fieldLabel}>Gym ID</span>
          <span className={`${value} font-medium tracking-[0.04em]`}>{gymCode}</span>
        </div>
        <div className={field}>
          <span className={fieldLabel}>Timezone</span>
          <span className={value}>IST · UTC+05:30</span>
        </div>
        <div className={field}>
          <span className={fieldLabel}>Currency</span>
          <input type="hidden" name="currency" value={currency} />
          <span className={`${value} uppercase`}>{currency}</span>
        </div>
        <div className={`${field} col-span-full`}>
          <span className={fieldLabel}>{contactEmail ? "Sign-in email" : "Sign-in method"}</span>
          {/* Always the signed-in owner's own account email — kept in the
              submitted FormData (a disabled input would be dropped, failing
              contactEmail's required-field check on every save), but shown
              as plain text since it can't be edited here. */}
          <input type="hidden" name="contactEmail" value={contactEmail ?? ""} />
          <span className={`${value} break-all`}>{contactEmail || "Phone · WhatsApp OTP"}</span>
          {errors.contactEmail ? (
            <span className="text-[13px] font-semibold text-accent">{errors.contactEmail}</span>
          ) : null}
        </div>
        {addressLocked || geoLocked ? (
          <div className={`${field} col-span-full`}>
            <span className={fieldLabel}>Address</span>
            <span className={`${value} whitespace-pre-line`}>{fullAddress}</span>
          </div>
        ) : null}
        {addressLocked || geoLocked ? (
          <a
            href="mailto:support@myfitdesk.app?subject=Gym%20details%20correction"
            className="col-span-full inline-flex min-h-[44px] w-fit items-center text-[13px] text-accent underline-offset-2 hover:underline"
          >
            Set during onboarding · Request a correction
          </a>
        ) : null}
      </div>

      <div className={grid}>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={fieldLabel}>Opens at</span>
          <TimePicker name="opensAt" defaultValue={opensAt ?? ""} ariaLabel="Opening time" />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className={fieldLabel}>Closes at</span>
          <TimePicker name="closesAt" defaultValue={closesAt ?? ""} ariaLabel="Closing time" />
        </label>

        <label className="col-span-full flex min-w-0 flex-col gap-1.5">
          <span className={fieldLabel}>Contact number</span>
          <PhoneInputIN
            name="contactPhone"
            defaultValue={contactPhone ?? ""}
            value={phone}
            onChange={setPhone}
            prefixClassName={`flex h-11 flex-shrink-0 items-center border-[1.5px] border-r-0 px-3 text-[15px] text-mute ${
              errors.contactPhone ? "border-accent" : "border-line"
            } bg-sand`}
            inputClassName={inputClass(!!errors.contactPhone)}
          />
          {errors.contactPhone ? (
            <span className="text-[13px] font-semibold text-accent">{errors.contactPhone}</span>
          ) : (
            <span className={fieldHint}>
              Also your WhatsApp sign-in number. Changing it changes that sign-in; clearing the gym contact leaves your sign-in number unchanged.
            </span>
          )}
        </label>

        {/* Gyms that onboarded before identity locking can still fill these in once. */}
        {!addressLocked ? (
          <label className="col-span-full flex min-w-0 flex-col gap-1.5">
            <span className={fieldLabel}>
              Street address
              <RequiredMark />
            </span>
            <textarea
              name="address"
              rows={2}
              defaultValue={address ?? ""}
              placeholder="2nd Floor, 100 Ft Road, Indiranagar"
              required
              className={fieldTextarea(!!errors.address)}
            />
            {errors.address ? <span className="text-[13px] font-semibold text-accent">{errors.address}</span> : null}
          </label>
        ) : null}

        {!geoLocked ? (
          <>
            <label className="col-span-full flex min-w-0 flex-col gap-1.5">
              <span className={fieldLabel}>
                Country
                <RequiredMark />
              </span>
              <Select
                name="country"
                aria-label="Country"
                placeholder="Select country"
                options={Object.keys(GEO).map((c) => ({ value: c, label: c }))}
                value={selectedCountry}
                onChange={(next) => {
                  setSelectedCountry(next);
                  setSelectedState("");
                  setSelectedCity("");
                }}
                required
              />
              {errors.country ? <span className="text-[13px] font-semibold text-accent">{errors.country}</span> : null}
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className={fieldLabel}>
                State
                <RequiredMark />
              </span>
              <Select
                name="state"
                aria-label="State"
                placeholder="Select state"
                options={statesFor(selectedCountry).map((st) => ({ value: st, label: st }))}
                value={selectedState}
                onChange={(next) => {
                  setSelectedState(next);
                  setSelectedCity("");
                }}
                disabled={!selectedCountry}
                required
              />
              {errors.state ? <span className="text-[13px] font-semibold text-accent">{errors.state}</span> : null}
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className={fieldLabel}>
                City
                <RequiredMark />
              </span>
              {/* Searchable suggestions that still accept towns outside the
                  curated list, matching server validation. */}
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
              />
              {errors.city ? <span className="text-[13px] font-semibold text-accent">{errors.city}</span> : null}
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className={fieldLabel}>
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
                <span className="text-[13px] font-semibold text-accent">{errors.postalCode}</span>
              ) : pincode.length === 6 && !isValidIndianPincode(pincode) && selectedCountry === "India" ? (
                <span className="text-[13px] font-semibold text-accent">That doesn&apos;t look like a valid PIN code.</span>
              ) : null}
            </label>
          </>
        ) : null}
      </div>

      {loginPhoneChanged && contactEmail ? (
        <label className="flex flex-col gap-2 border-[1.5px] border-line p-4">
          <span className="text-[15px] font-medium">Confirm your sign-in number change</span>
          <p className={fieldHint}>Enter your current password before saving the new number.</p>
          <PasswordField name="currentPassword" label="Current password" required autoComplete="current-password" className={inputClass(!!errors.currentPassword)} />
          {errors.currentPassword ? <span role="alert" className="text-[13px] text-accent">{errors.currentPassword}</span> : null}
        </label>
      ) : null}
      {loginPhoneChanged && !contactEmail ? <p className={fieldHint}>Contact support to securely change your phone login number.</p> : null}
      {formState.ok && !pending ? <p role="status" className={okText}>Gym profile saved.</p> : null}
      {formState.formError ? <p role="alert" className={errorBox}>{formState.formError}</p> : null}

      <Button type="submit" variant="primary" fullWidth className="sm:w-auto sm:self-start" icon={SaveIcon} pending={pending} pendingLabel="Saving…">Save changes</Button>
    </form>
  );
}
