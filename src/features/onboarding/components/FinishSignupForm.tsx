"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { completeGymSignup, type FinishSignupState } from "@/features/onboarding/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ButtonLabel } from "@/components/ButtonLabel";
import { RequiredMark } from "@/components/RequiredMark";
import { ConfirmIcon, UploadImageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { GEO, statesFor, citiesFor, pincodeForCity, stateCityForPincode, isValidIndianPincode } from "@/features/settings/geo";

const initialState: FinishSignupState = { error: null };

const inputClass = "w-full border-[1.5px] border-ink bg-paper px-3 py-3 text-sm text-ink outline-none";
const fieldLabelClass = "text-[9px] font-bold uppercase tracking-[0.14em] text-mute";
const sectionLabelClass = "text-[10px] font-bold uppercase tracking-[0.14em] text-ink";

/**
 * Gym identity — name, logo, address, contact phone — is collected here.
 * None of it is locked afterward (Settings' own gym-profile form can change
 * every one of these later), so the logo specifically is optional, matching
 * the spec: nothing here is a one-shot "get it right now or never" moment.
 */
export function FinishSignupForm({
  defaultGymName,
  defaultFirstName,
  defaultLastName,
  defaultPhone,
}: {
  defaultGymName: string;
  defaultFirstName: string;
  defaultLastName: string;
  defaultPhone: string;
}) {
  const [state, formAction, pending] = useActionState(completeGymSignup, initialState);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [logoName, setLogoName] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);

  const [ownerPhone, setOwnerPhone] = useState(defaultPhone.replace(/\D/g, "").slice(-10));
  const [gymPhone, setGymPhone] = useState("");
  const [sameAsOwnerPhone, setSameAsOwnerPhone] = useState(false);

  const [selectedCountry, setSelectedCountry] = useState("India");
  const [selectedState, setSelectedState] = useState("");
  const [selectedCity, setSelectedCity] = useState("");
  const [pincode, setPincode] = useState("");

  // Detected once, client-side only — Intl.DateTimeFormat is a browser API,
  // so this can't run during the server render. Display-only per the spec
  // ("allow users to change this later inside Settings, not onboarding");
  // the value still rides along as a hidden field so a gym outside IST
  // doesn't silently inherit the DB column's 'Asia/Kolkata' default (see
  // completeGymSignup's own comment on this field).
  const [detectedTimezone, setDetectedTimezone] = useState<string | null>(null);
  useEffect(() => {
    // Deliberately not a useState lazy initializer: that would run during
    // the server render too (Node's own timezone, not the visitor's), and
    // differ from the client's real value on hydration — a mismatch error
    // for zero benefit, since nothing here needs the value before paint.
    let detected: string | null;
    try {
      detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      detected = null;
    }
    // One-time client-only browser API read, not a value derivable during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDetectedTimezone(detected);
  }, []);

  function handleLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setLogoName(null);
      return;
    }
    if (!file.type.startsWith("image/")) {
      setLogoError("Choose an image file.");
      e.target.value = "";
      setLogoName(null);
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      setLogoError(`Image size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
      e.target.value = "";
      setLogoName(null);
      return;
    }
    setLogoError(null);
    setLogoName(file.name);
  }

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

  function handleSameAsOwnerPhone(checked: boolean) {
    setSameAsOwnerPhone(checked);
    if (checked) setGymPhone(ownerPhone);
  }

  function handleOwnerPhoneChange(digits: string) {
    setOwnerPhone(digits);
    if (sameAsOwnerPhone) setGymPhone(digits);
  }

  return (
    <form action={formAction} encType="multipart/form-data" className="flex flex-col gap-6 p-6">
      {detectedTimezone ? <input type="hidden" name="timezone" value={detectedTimezone} /> : null}

      <div className="flex flex-col gap-4">
        <span className={sectionLabelClass}>Gym details</span>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
              First name
              <RequiredMark />
            </span>
            <input
              name="firstName"
              defaultValue={defaultFirstName}
              autoComplete="given-name"
              required
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>Last name</span>
            <input
              name="lastName"
              defaultValue={defaultLastName}
              autoComplete="family-name"
              className={inputClass}
            />
          </label>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym name
            <RequiredMark />
          </span>
          <input name="gymName" defaultValue={defaultGymName} required className={inputClass} />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym logo <span className="normal-case tracking-normal text-mute3">(optional)</span>
          </span>
          <button
            type="button"
            onClick={() => logoInputRef.current?.click()}
            className="flex min-h-[52px] w-full items-center gap-3 border-[1.5px] border-dashed border-ink px-3.5 py-3 text-left"
          >
            <UploadImageIcon size={ICON_SIZE.button} aria-hidden className="flex-shrink-0" />
            <span className="min-w-0 flex-1 truncate text-[13px]">{logoName ?? "Upload gym logo"}</span>
          </button>
          <input
            ref={logoInputRef}
            type="file"
            name="logo"
            accept="image/*"
            className="hidden"
            onChange={handleLogoChange}
          />
          {logoError ? (
            <span className="text-[10px] font-semibold text-accent">{logoError}</span>
          ) : (
            <span className="text-[10.5px] text-mute3">Optional — you can add this later.</span>
          )}
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Owner phone <span className="normal-case tracking-normal text-mute3">(optional)</span>
          </span>
          <PhoneInputIN
            name="phone"
            value={ownerPhone}
            onChange={handleOwnerPhoneChange}
            prefixClassName="flex flex-shrink-0 items-center border-[1.5px] border-r-0 border-ink bg-sand px-3 text-sm font-bold text-mute"
            inputClassName={`min-w-0 flex-1 ${inputClass}`}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym contact phone
            <RequiredMark />
          </span>
          <PhoneInputIN
            name="contactPhone"
            value={gymPhone}
            onChange={(digits) => {
              setGymPhone(digits);
              setSameAsOwnerPhone(false);
            }}
            prefixClassName="flex flex-shrink-0 items-center border-[1.5px] border-r-0 border-ink bg-sand px-3 text-sm font-bold text-mute"
            inputClassName={`min-w-0 flex-1 ${inputClass}`}
          />
          <label className="mt-0.5 flex items-center gap-2 text-[11px] font-medium text-mute">
            <input
              type="checkbox"
              checked={sameAsOwnerPhone}
              onChange={(e) => handleSameAsOwnerPhone(e.target.checked)}
              disabled={!ownerPhone}
              className="h-3.5 w-3.5 border-[1.5px] border-ink accent-accent disabled:opacity-50"
            />
            Same as owner phone
          </label>
        </label>
      </div>

      <div className="flex flex-col gap-4 border-t-[1.5px] border-line pt-5">
        <span className={sectionLabelClass}>Location</span>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Street address
            <RequiredMark />
          </span>
          <textarea
            name="address"
            rows={2}
            placeholder="2nd Floor, 100 Ft Road, Indiranagar"
            required
            className={`${inputClass} resize-none leading-relaxed`}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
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
            className={inputClass}
          >
            <option value="">Select country</option>
            {Object.keys(GEO).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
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
              className={`${inputClass} disabled:opacity-50`}
            >
              <option value="">Select state</option>
              {statesFor(selectedCountry).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
              City
              <RequiredMark />
            </span>
            <input
              name="city"
              list="onboarding-city-options"
              value={selectedCity}
              onChange={(e) => handleCityChange(e.target.value)}
              disabled={!selectedState}
              required
              placeholder={selectedState ? "e.g. Kadapa" : "Select a state first"}
              className={`${inputClass} disabled:opacity-50`}
            />
            <datalist id="onboarding-city-options">
              {citiesFor(selectedCountry, selectedState).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Postal / PIN code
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
            className={`${inputClass} tracking-[0.08em]`}
          />
          {pincode.length === 6 && !isValidIndianPincode(pincode) && selectedCountry === "India" ? (
            <span className="text-[10px] font-semibold text-accent">That doesn&apos;t look like a valid PIN code.</span>
          ) : null}
        </label>

        <p className="text-[10.5px] text-mute3">
          Timezone detected automatically
          {detectedTimezone ? <span className="font-semibold text-mute"> — {detectedTimezone}</span> : null}. You
          can change this later in Settings.
        </p>
      </div>

      {state.error ? (
        <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center mt-1 w-full bg-ink py-3.5 text-[12px] font-bold uppercase tracking-[0.14em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={ConfirmIcon} pending={pending}>
          {pending ? "Setting up…" : "Finish gym setup"}
        </ButtonLabel>
      </button>
    </form>
  );
}
