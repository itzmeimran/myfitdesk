"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { RestoreIcon } from "@/core/ui/icons";
import { restoreMemberAction, type RestoreMemberState } from "@/features/members/actions";

const initialState: RestoreMemberState = { error: null };

/** Restore for the Archived members list. A refusal (a mobile number another
 * member now holds, billing read-only) is shown under the button instead of
 * being thrown into the page's error boundary. */
export function RestoreMemberButton({ memberId }: { memberId: string }) {
  const [state, formAction] = useActionState(restoreMemberAction, initialState);

  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <input type="hidden" name="memberId" value={memberId} />
      <SubmitButton variant="secondary" size="sm" icon={RestoreIcon} pendingLabel="Restoring…">
        Restore
      </SubmitButton>
      {state.error ? (
        <p role="alert" className="max-w-[16rem] text-right text-[11px] leading-snug text-accent">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
