"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { ConfirmIcon, SpinnerIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { AddMemberForm, type AddMemberResult } from "@/features/members/components/AddMemberForm";
import { getAddMemberOptions, type AddMemberOptions } from "@/features/payments/global-payment-actions";
import { convertLead } from "../actions";
import type { LeadRow } from "../queries";

/** Converting a lead reuses the exact same "add a member" flow every other
 * entry point in this app already goes through (AddMemberForm's sheet
 * variant) rather than a second, parallel member-creation form — the same
 * reasoning the global Add-payment sheet's own "no member found, add one"
 * detour already established. The lead is only ever marked converted after
 * that flow reports back a real member id. */
export function ConvertLeadSheet({ lead }: { lead: LeadRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<AddMemberOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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
    const fd = new FormData();
    fd.set("leadId", lead.id);
    fd.set("memberId", result.memberId);
    await convertLead(fd);
    setOpen(false);
    router.refresh();
  }

  const localPhoneDigits = lead.phone_e164 ? lead.phone_e164.replace(/\D/g, "").slice(-10) : "";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="press-scale flex min-h-[46px] flex-1 items-center justify-center gap-2 bg-hi text-[12px] font-bold text-ink transition-colors hover:bg-ink hover:text-hi"
      >
        <ConfirmIcon size={ICON_SIZE.button} aria-hidden />
        Convert to member
      </button>

      <Sheet open={open} onClose={() => setOpen(false)} eyebrow="Convert lead" title={lead.name}>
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
