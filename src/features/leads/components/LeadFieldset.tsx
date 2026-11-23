"use client";
import { DatePicker } from "@/components/DatePicker";


import { useState } from "react";
import { Select } from "@/components/Select";
import { SearchableSelect } from "@/components/SearchableSelect";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { ReferredByField } from "./ReferredByField";
import { WhatsAppPermissionField } from "@/features/whatsapp/components/WhatsAppPermissionField";

const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

const SOURCES = [
  { value: "walk_in", label: "Walk-in" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "website", label: "Website" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "advertisement", label: "Advertisement" },
  { value: "other", label: "Other" },
];

const GENDERS = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "other", label: "Other" },
];

function DateField({
  name,
  label,
  defaultValue,
}: {
  name: string;
  label: string;
  defaultValue?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
      {label}
      <div className="relative">
        <DatePicker name={name}
defaultValue={defaultValue}
ariaLabel={name}
size="field" />
      </div>
    </label>
  );
}

/**
 * Phase 11: reordered so the fields a staff member actually needs to hand
 * over a lead — name, mobile, email, source — come first, with everything
 * else (age, gender, interested plan/service, assigned staff, dates, notes)
 * grouped below as secondary detail. `source` is now the app's own `Select`
 * (not a native `<select>`) both for the design-system reason every other
 * dropdown in this app already made this switch, and because it needs to be
 * reactive here — picking "Referral" reveals the "Referred by" field
 * (Phase 9), which a native, uncontrolled `<select>` can't drive.
 */
export function LeadFieldset({
  plans,
  staff,
  defaults,
}: {
  plans: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  defaults?: {
    name: string;
    phone: string;
    email: string;
    age: string;
    gender: string;
    source: string;
    interestedPlanId: string;
    interestedService: string;
    assignedStaffId: string;
    expectedJoiningDate: string;
    followUpDate: string;
    notes: string;
    referredByName: string;
    referredByMemberId: string;
    referredByPhone: string | null;
    whatsappPermissionStatus: "unknown" | "opted_in" | "opted_out";
  };
}) {
  const [source, setSource] = useState(defaults?.source ?? "walk_in");

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <input name="name" placeholder="Name *" defaultValue={defaults?.name} required className={fieldClass} />
        {/* Stacked below `sm` (a real phone viewport, not this Sheet's own
            capped width — Tailwind breakpoints read the viewport, so this
            still pairs up on a desktop even though the Sheet itself never
            gets close to 640px): the phone widget alone already needs
            ~120px for "+91" + 10 digits, and an email address is often
            longer than a half-width mobile column can show while typing —
            halving both into one row is what made this pair the field that
            overflowed on a phone. */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <PhoneInputIN name="phone" defaultValue={defaults?.phone} required />
          <input name="email" type="email" placeholder="Email" defaultValue={defaults?.email} className={fieldClass} />
        </div>
        <p className="text-[10.5px] text-mute">
          A mobile number is required — it&apos;s how this lead gets followed up. Email is optional, on top of it.
        </p>

        {defaults ? <WhatsAppPermissionField defaultValue={defaults.whatsappPermissionStatus} /> : null}

        <Select
          name="source"
          options={SOURCES}
          value={source}
          onChange={setSource}
          required
          requiredMessage="Choose a lead source."
          aria-label="Lead source"
        />
        {source === "referral" ? (
          <ReferredByField
            defaultName={defaults?.referredByName}
            defaultSelected={
              defaults?.referredByMemberId
                ? { id: defaults.referredByMemberId, name: defaults.referredByName, phone: defaults.referredByPhone ?? null }
                : null
            }
          />
        ) : null}
      </div>

      <div className="flex flex-col gap-2.5 border-t-[1.5px] border-line pt-3">
        <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute2">More detail (optional)</span>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <input name="age" type="number" min="1" max="119" placeholder="Age" defaultValue={defaults?.age} className={fieldClass} />
          <Select
            name="gender"
            options={GENDERS}
            defaultValue={defaults?.gender ?? ""}
            placeholder="Gender"
            aria-label="Gender"
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <SearchableSelect
            name="interestedPlanId"
            options={plans.map((p) => ({ value: p.id, label: p.name }))}
            defaultValue={defaults?.interestedPlanId ?? ""}
            placeholder="Interested plan"
            aria-label="Interested plan"
            searchPlaceholder="Search plans or categories…"
            noResultsMessage="No matching plans."
          />
          <input
            name="interestedService"
            placeholder="Interested service"
            defaultValue={defaults?.interestedService}
            className={fieldClass}
          />
        </div>

        <Select
          name="assignedStaffId"
          options={staff.map((s) => ({ value: s.id, label: s.name }))}
          defaultValue={defaults?.assignedStaffId ?? ""}
          placeholder="Assigned to"
          aria-label="Assigned to"
        />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <DateField name="expectedJoiningDate" label="Expected joining" defaultValue={defaults?.expectedJoiningDate} />
          <DateField name="followUpDate" label="Follow-up date" defaultValue={defaults?.followUpDate} />
        </div>

        <textarea
          name="notes"
          placeholder="Notes"
          defaultValue={defaults?.notes}
          rows={2}
          className={`${fieldClass} resize-none`}
        />
      </div>
    </>
  );
}
