"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { ConfirmIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BTN_PRIMARY } from "@/core/ui/button-styles";
import { AddMemberForm, type AddMemberResult } from "@/features/members/components/AddMemberForm";
import { getAddMemberOptions, type AddMemberOptions } from "@/features/payments/global-payment-actions";
import { convertLead } from "../actions";
import type { LeadRow } from "../queries";

/** Converting a lead reuses the exact same "add a member" flow every other
 * entry point in this app already goes through (AddMemberForm's sheet
 * variant) rather than a second, parallel member-creation form — the same
 * reasoning the global Add-payment sheet's own "no member found, add one"
 * detour already established. The lead is only ever marked converted after
 * that flow reports back a real member id.
 *
 * Phase 5: name/phone/gender were already carried over; email and the
 * interested plan now are too, so nothing already captured on the lead has
 * to be re-typed. Age, notes and interested service have no matching field
 * on a member (this schema tracks none of them there), so they're shown as
 * read-only context above the form instead of being silently dropped. */
export function ConvertLeadSheet({ lead, interestedPlanName }: { lead: LeadRow; interestedPlanName: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<AddMemberOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || options || loadError) return;
    let cancelled = false;
    getAddMemberOptions()
      .then((result) => {
        if (cancelled) return;
        if (!result) setLoadError("No branch is selected right now.");
        else setOptions(result);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Couldn't load the member form. Try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, options, loadError]);

  async function handleCompleted(result: AddMemberResult) {
    // The member itself already exists at this point (AddMemberForm's own
    // write already succeeded) — this only links the lead row to it. A
    // transient failure here must not look like the whole conversion
    // failed (the member is real either way), and it must not throw
    // uncaught: this is called imperatively, not bound to a <form action>,
    // so nothing upstream of this component would catch it.
    setConvertError(null);
    try {
      const fd = new FormData();
      fd.set("leadId", lead.id);
      fd.set("memberId", result.memberId);
      await convertLead(fd);
      setOpen(false);
      router.refresh();
    } catch (err) {
      setConvertError(
        err instanceof Error
          ? `The new member was created, but linking this lead to them failed: ${err.message}`
          : "The new member was created, but linking this lead to them failed. Try again.",
      );
    }
  }

  const localPhoneDigits = lead.phone_e164 ? lead.phone_e164.replace(/\D/g, "").slice(-10) : "";

  const contextLines: string[] = [];
  if (lead.age !== null) contextLines.push(`Age ${lead.age}`);
  if (interestedPlanName) contextLines.push(`Interested in ${interestedPlanName}`);
  if (lead.interested_service) contextLines.push(lead.interested_service);
  if (lead.notes) contextLines.push(lead.notes);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${BTN_PRIMARY} min-h-[46px] flex-1`}
      >
        <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
        Convert to member
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Convert lead" title={lead.name}>
        {contextLines.length > 0 ? (
          <div className="mb-3 flex flex-col gap-1 border-[1.5px] border-line bg-sand/40 p-2.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">From this lead</span>
            {contextLines.map((line, i) => (
              <p key={i} className="text-[12px] leading-relaxed text-ink">
                {line}
              </p>
            ))}
          </div>
        ) : null}

        {convertError ? (
          <p className="mb-3 border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {convertError}
          </p>
        ) : null}

        {loadError ? (
          <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {loadError}
          </p>
        ) : !options ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-mute">
            <SpinnerIcon size={16} className="animate-spin" aria-hidden />
            Loading…
          </div>
        ) : (
          <AddMemberForm
            key={lead.id}
            variant="sheet"
            plans={options.plans}
            branches={options.branches}
            defaultBranchId={options.defaultBranchId}
            trainers={options.trainers}
            prefillName={lead.name}
            prefillPhone={localPhoneDigits}
            prefillEmail={lead.email ?? ""}
            prefillPlanId={lead.interested_plan_id ?? ""}
            // The lead's own gender carries over so it isn't asked twice —
            // "other" isn't a member gender option (members.gender is a
            // plain optional Male/Female), so that one case is left unset
            // for the person converting to choose.
            prefillGender={lead.gender === "male" || lead.gender === "female" ? lead.gender : null}
            onCompleted={handleCompleted}
            onCancel={(created) => {
              if (created) void handleCompleted(created);
              else setOpen(false);
            }}
          />
        )}
      </Sheet>
    </>
  );
}
