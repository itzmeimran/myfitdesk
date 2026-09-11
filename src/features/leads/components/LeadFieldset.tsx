"use client";

const fieldClass = "border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

const SOURCES: { value: string; label: string }[] = [
  { value: "walk_in", label: "Walk-in" },
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "website", label: "Website" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "advertisement", label: "Advertisement" },
  { value: "other", label: "Other" },
];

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
  };
}) {
  return (
    <>
      <input name="name" placeholder="Name *" defaultValue={defaults?.name} required className={fieldClass} />
      <div className="grid grid-cols-2 gap-2.5">
        <input name="phone" placeholder="Mobile number" defaultValue={defaults?.phone} className={fieldClass} />
        <input name="email" type="email" placeholder="Email (optional)" defaultValue={defaults?.email} className={fieldClass} />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <input name="age" type="number" min="1" max="119" placeholder="Age (optional)" defaultValue={defaults?.age} className={fieldClass} />
        <select name="gender" defaultValue={defaults?.gender ?? ""} className={fieldClass}>
          <option value="">Gender (optional)</option>
          <option value="male">Male</option>
          <option value="female">Female</option>
          <option value="other">Other</option>
        </select>
      </div>

      <select name="source" defaultValue={defaults?.source ?? "walk_in"} required className={fieldClass}>
        {SOURCES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>

      <div className="grid grid-cols-2 gap-2.5">
        <select name="interestedPlanId" defaultValue={defaults?.interestedPlanId ?? ""} className={fieldClass}>
          <option value="">Interested plan (optional)</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          name="interestedService"
          placeholder="Interested service (optional)"
          defaultValue={defaults?.interestedService}
          className={fieldClass}
        />
      </div>

      <select name="assignedStaffId" defaultValue={defaults?.assignedStaffId ?? ""} className={fieldClass}>
        <option value="">Assigned to (optional)</option>
        {staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Expected joining
          <input
            name="expectedJoiningDate"
            type="date"
            defaultValue={defaults?.expectedJoiningDate}
            className={`${fieldClass} normal-case tracking-normal`}
          />
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] font-bold uppercase tracking-[0.1em] text-mute">
          Follow-up date
          <input
            name="followUpDate"
            type="date"
            defaultValue={defaults?.followUpDate}
            className={`${fieldClass} normal-case tracking-normal`}
          />
        </label>
      </div>

      <textarea name="notes" placeholder="Notes (optional)" defaultValue={defaults?.notes} rows={2} className={`${fieldClass} resize-none`} />
    </>
  );
}
