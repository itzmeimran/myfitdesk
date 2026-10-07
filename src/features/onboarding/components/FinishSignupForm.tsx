"use client";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { SearchableSelect } from "@/components/SearchableSelect";
import onboardingStyles from "@/components/onboarding/OnboardingForm.module.css";


import { useActionState, useEffect, useRef, useState } from "react";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { completeGymSignup, type FinishSignupState } from "@/features/onboarding/actions";
import { PhoneInputIN } from "@/components/PhoneInputIN";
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
  const [state, formAction, pending] = useActionState(
    async (previous: FinishSignupState, formData: FormData): Promise<FinishSignupState> => {
      try {
        return await completeGymSignup(previous, formData);
      } catch (error) {
        if (isRedirectError(error)) throw error;
        return { error: "Couldn't finish gym setup. Please try again. If this keeps happening, sign out and sign in again." };
      }
    },
    initialState,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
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

  useEffect(() => {
    // React resets forms even when a resolved action returns an error, and
    // suppresses React event handlers during that commit. A native listener
    // preserves all entered fields and the optional file; success redirects.
    const form = formRef.current;
    const preserveValues = (event: Event) => event.preventDefault();
    form?.addEventListener("reset", preserveValues);
    return () => form?.removeEventListener("reset", preserveValues);
  }, []);

  useEffect(() => {
    if (!pending && state.error) {
      errorRef.current?.focus();
      errorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [pending, state]);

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
    <form
      ref={formRef}
      action={formAction}
      className={`${onboardingStyles.form} flex flex-col gap-6 p-6`}
    >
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
            data-field-control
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
          <span className="text-[10.5px] text-mute3">
            Use a number for this account. If left blank, we use the gym contact phone for your login.
          </span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym contact phone
            <RequiredMark />
          </span>
          <PhoneInputIN
            name="contactPhone"
            required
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
          <Select name="country"
value={String(selectedCountry)}
onChange={(e) => {
              setSelectedCountry(e);
              setSelectedState("");
              setSelectedCity("");
            }}
required
aria-label={"country"}
options={[({ value: String(""), label: "Select country" }), ...(Object.keys(GEO).map((c) => (
              ({ value: String(c), label: String(c) })
            )))]} />
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
              State
              <RequiredMark />
            </span>
            <Select name="state"
value={String(selectedState)}
onChange={(e) => {
                setSelectedState(e);
                setSelectedCity("");
              }}
disabled={!selectedCountry}
required
aria-label={"state"}
options={[({ value: String(""), label: "Select state" }), ...(statesFor(selectedCountry).map((s) => (
                ({ value: String(s), label: String(s) })
              )))]} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={fieldLabelClass}>
              City
              <RequiredMark />
            </span>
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
          All dates, reports and scheduled messages use Indian Standard Time (IST).
        </p>
      </div>

      {state.error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent outline-none">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" fullWidth icon={ConfirmIcon} pending={pending} pendingLabel="Setting up…">Finish gym setup</Button>
    </form>
  );
}
