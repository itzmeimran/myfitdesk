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
import { NextIcon, UploadImageIcon, EditIcon, CancelIcon } from "@/core/ui/icons";
import { onboardingInput, onboardingLabel } from "@/components/onboarding/OnboardingShell";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { MAX_AVATAR_UPLOAD_BYTES, AVATAR_MAX_SIZE_LABEL } from "@/core/storage/avatar-limits";
import { GEO, statesFor, citiesFor, pincodeForCity, stateCityForPincode, isValidIndianPincode } from "@/features/settings/geo";

const initialState: FinishSignupState = { error: null };

const inputClass = onboardingInput;
const fieldLabelClass = onboardingLabel;
const phonePrefixClass = "flex h-12 flex-shrink-0 items-center border border-r-0 border-[#d9cfc3] bg-sand px-3 text-base text-mute";
const hintClass = "text-[13px] text-mute2";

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
  const [logo, setLogo] = useState<{ url: string; name: string; size: string } | null>(null);
  const [dragging, setDragging] = useState(false);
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

  function applyLogo(file: File | null) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setLogoError("Choose an image file.");
      return;
    }
    if (file.size > MAX_AVATAR_UPLOAD_BYTES) {
      setLogoError(`Image size must be less than ${AVATAR_MAX_SIZE_LABEL}.`);
      return;
    }
    // Put the file in the real input so it submits with the form.
    if (logoInputRef.current) {
      const dt = new DataTransfer();
      dt.items.add(file);
      logoInputRef.current.files = dt.files;
    }
    setLogoError(null);
    const kb = file.size / 1024;
    setLogo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return {
        url: URL.createObjectURL(file),
        name: file.name,
        size: kb > 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`,
      };
    });
  }

  function handleLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > MAX_AVATAR_UPLOAD_BYTES) {
      applyLogo(file);
      e.target.value = "";
      return;
    }
    applyLogo(file);
  }

  function removeLogo() {
    if (logo) URL.revokeObjectURL(logo.url);
    if (logoInputRef.current) logoInputRef.current.value = "";
    setLogo(null);
    setLogoError(null);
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
    <form ref={formRef} action={formAction} className={`${onboardingStyles.form} flex flex-col gap-5`}>
      <div className="flex flex-col gap-1.5">
        <span className={fieldLabelClass}>
          Logo <span className="font-normal text-mute2">· optional</span>
        </span>
        <input
          ref={logoInputRef}
          type="file"
          name="logo"
          accept="image/*"
          className="hidden"
          onChange={handleLogoChange}
        />
        {logo ? (
          <div className="flex items-center gap-3.5 border border-[#d9cfc3] bg-white p-3">
            <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden border border-sand bg-white p-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logo.url} alt="Logo preview" className="max-h-full max-w-full object-contain" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{logo.name}</p>
              <p className="mt-0.5 text-[13px] text-mute2">{logo.size}</p>
            </div>
            <Button variant="secondary" size="sm" icon={EditIcon} onClick={() => logoInputRef.current?.click()}>
              Replace
            </Button>
            <button
              type="button"
              onClick={removeLogo}
              aria-label="Remove logo"
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center text-mute2 hover:bg-tint hover:text-accent"
            >
              <CancelIcon size={ICON_SIZE.button} aria-hidden />
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-field-control
            onClick={() => logoInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              applyLogo(e.dataTransfer.files[0] ?? null);
            }}
            className={`flex w-full items-center gap-3.5 border-[1.5px] border-dashed p-3.5 text-left transition-colors hover:border-accent ${
              dragging ? "border-accent bg-tint" : "border-[#cfc4b7] bg-white"
            }`}
          >
            <span className="flex h-[52px] w-[52px] flex-shrink-0 items-center justify-center bg-sand text-mute">
              <UploadImageIcon size={22} aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold">
                Drop logo here or <span className="text-accent underline underline-offset-[3px]">browse</span>
              </span>
              <span className="mt-0.5 block text-[13px] text-mute2">Image · max {AVATAR_MAX_SIZE_LABEL}</span>
            </span>
          </button>
        )}
        {logoError ? <span className="text-[13px] text-accent">{logoError}</span> : null}
      </div>

      <div className="grid grid-cols-1 gap-5 min-[420px]:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            First name
            <RequiredMark />
          </span>
          <input name="firstName" defaultValue={defaultFirstName} autoComplete="given-name" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>Last name</span>
          <input name="lastName" defaultValue={defaultLastName} autoComplete="family-name" className={inputClass} />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={fieldLabelClass}>
          Gym name
          <RequiredMark />
        </span>
        <input name="gymName" defaultValue={defaultGymName} placeholder="Iron House Fitness" required className={inputClass} />
      </label>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym phone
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
            prefixClassName={phonePrefixClass}
            inputClassName={`min-w-0 flex-1 ${inputClass}`}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Owner phone <span className="font-normal text-mute2">· optional</span>
          </span>
          <PhoneInputIN
            name="phone"
            value={ownerPhone}
            onChange={handleOwnerPhoneChange}
            prefixClassName={phonePrefixClass}
            inputClassName={`min-w-0 flex-1 ${inputClass}`}
          />
        </label>
      </div>
      <label className="-mt-2 flex items-center gap-2 text-sm text-mute">
        <input
          type="checkbox"
          checked={sameAsOwnerPhone}
          onChange={(e) => handleSameAsOwnerPhone(e.target.checked)}
          disabled={!ownerPhone}
          className="h-[18px] w-[18px] accent-accent disabled:opacity-50"
        />
        Gym phone is the same as owner phone
      </label>

      <div className="h-px bg-[#e4dbcf]" />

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
          className={`${inputClass} h-auto resize-none py-3 leading-relaxed`}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={fieldLabelClass}>
          Country
          <RequiredMark />
        </span>
        <Select
          name="country"
          value={String(selectedCountry)}
          onChange={(e) => {
            setSelectedCountry(e);
            setSelectedState("");
            setSelectedCity("");
          }}
          required
          aria-label={"country"}
          options={[{ value: "", label: "Select country" }, ...Object.keys(GEO).map((c) => ({ value: String(c), label: String(c) }))]}
        />
      </label>

      <div className="grid grid-cols-1 gap-5 min-[420px]:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            State
            <RequiredMark />
          </span>
          <Select
            name="state"
            value={String(selectedState)}
            onChange={(e) => {
              setSelectedState(e);
              setSelectedCity("");
            }}
            disabled={!selectedCountry}
            required
            aria-label={"state"}
            options={[{ value: "", label: "Select state" }, ...statesFor(selectedCountry).map((st) => ({ value: String(st), label: String(st) }))]}
          />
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
          PIN code
          <RequiredMark />
        </span>
        <input
          name="postalCode"
          value={pincode}
          onChange={(e) => handlePincodeChange(e.target.value)}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={6}
          placeholder="560038"
          required
          className={inputClass}
        />
        {pincode.length === 6 && !isValidIndianPincode(pincode) && selectedCountry === "India" ? (
          <span className="text-[13px] text-accent">That doesn&apos;t look like a valid PIN code.</span>
        ) : null}
      </label>

      <p className={`${hintClass} -mt-2`}>India · All times in IST</p>

      {state.error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[13px] font-medium text-accent outline-none">
          {state.error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" fullWidth icon={NextIcon} pending={pending} pendingLabel="Setting up…">
        Continue
      </Button>
    </form>
  );
}
