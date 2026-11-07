"use client";
import { Button } from "@/components/Button";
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
import { stateCityForPincode, isValidIndianPincode } from "@/features/settings/geo";

// Major-metro PIN prefixes, so the common cases fill themselves in.
const PIN_PREFIX_GUESS: Record<string, { city: string; state: string }> = {
  "56": { city: "Bengaluru", state: "Karnataka" },
  "40": { city: "Mumbai", state: "Maharashtra" },
  "11": { city: "New Delhi", state: "Delhi" },
  "60": { city: "Chennai", state: "Tamil Nadu" },
  "50": { city: "Hyderabad", state: "Telangana" },
  "41": { city: "Pune", state: "Maharashtra" },
};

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

  const [gymPhone, setGymPhone] = useState("");
  const [pinFilled, setPinFilled] = useState(false);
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

  function handlePincodeChange(next: string) {
    const digits = next.replace(/\D/g, "").slice(0, 6);
    setPincode(digits);
    if (digits.length === 6) {
      const exact = stateCityForPincode("India", digits);
      const guess = exact ?? PIN_PREFIX_GUESS[digits.slice(0, 2)];
      if (guess) {
        setSelectedState(guess.state);
        setSelectedCity(guess.city);
        setPinFilled(true);
        return;
      }
    }
    setPinFilled(false);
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
                <span className="sm:hidden">Upload logo or</span>
                <span className="hidden sm:inline">Drop logo here or</span>{" "}
                <span className="text-accent underline underline-offset-[3px]">browse</span>
              </span>
              <span className="mt-0.5 block text-[13px] text-mute2">Image · max {AVATAR_MAX_SIZE_LABEL}</span>
            </span>
          </button>
        )}
        {logoError ? <span className="text-[13px] text-accent">{logoError}</span> : null}
      </div>

      <input type="hidden" name="firstName" value={defaultFirstName} />
      <input type="hidden" name="lastName" value={defaultLastName} />
      <input type="hidden" name="phone" value={defaultPhone.replace(/\D/g, "").slice(-10)} />
      <input type="hidden" name="country" value="India" />

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym name
            <RequiredMark />
          </span>
          <input name="gymName" defaultValue={defaultGymName} placeholder="Iron House Fitness" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            Gym phone
            <RequiredMark />
          </span>
          <PhoneInputIN
            name="contactPhone"
            required
            value={gymPhone}
            onChange={setGymPhone}
            prefixClassName={phonePrefixClass}
            inputClassName={`min-w-0 flex-1 ${inputClass}`}
          />
        </label>
      </div>

      <div className="h-px bg-[#e4dbcf]" />

      <label className="flex flex-col gap-1.5">
        <span className={fieldLabelClass}>
          Street address
          <RequiredMark />
        </span>
        <input
          name="address"
          autoComplete="street-address"
          placeholder="2nd Floor, 100 Ft Road, Indiranagar"
          required
          className={inputClass}
        />
      </label>

      <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-3">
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
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            City
            <RequiredMark />
          </span>
          <input
            name="city"
            value={selectedCity}
            onChange={(e) => setSelectedCity(e.target.value)}
            autoComplete="address-level2"
            placeholder="Bengaluru"
            required
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={fieldLabelClass}>
            State
            <RequiredMark />
          </span>
          <input
            name="state"
            value={selectedState}
            onChange={(e) => setSelectedState(e.target.value)}
            autoComplete="address-level1"
            placeholder="Karnataka"
            required
            className={inputClass}
          />
        </label>
      </div>
      {pincode.length === 6 && !isValidIndianPincode(pincode) ? (
        <span className="-mt-3 text-[13px] text-accent">That doesn&apos;t look like a valid PIN code.</span>
      ) : null}
      <p className={`${hintClass} -mt-2`}>{pinFilled ? "City and state filled from PIN. Edit if needed." : "India · All times in IST"}</p>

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
