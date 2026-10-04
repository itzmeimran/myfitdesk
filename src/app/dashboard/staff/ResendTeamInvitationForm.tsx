"use client";

import { Button } from "@/components/Button";
import { useActionState } from "react";
import { SendIcon } from "@/core/ui/icons";
import {
  resendTeamInvitation,
  type ResendTeamInvitationState,
} from "./actions";

const initialState: ResendTeamInvitationState = { error: null, sent: false };

export function ResendTeamInvitationForm({ membershipId }: { membershipId: string }) {
  const [state, action, pending] = useActionState(resendTeamInvitation, initialState);

  return (
    <div className="flex flex-col items-end gap-1.5">
      <form action={action}>
        <input type="hidden" name="membershipId" value={membershipId} />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          icon={SendIcon}
          pending={pending}
          pendingLabel="Sending…"
          aria-label={pending ? "Sending invitation" : "Resend WhatsApp invite"}
        >
          <span className="sm:hidden">Resend</span>
          <span className="hidden sm:inline">Resend WhatsApp Invite</span>
        </Button>
      </form>
      {state.error ? (
        <span role="alert" className="max-w-72 text-right text-[10px] font-medium leading-snug text-accent">
          {state.error}
        </span>
      ) : state.sent ? (
        <span role="status" className="text-[10px] font-medium text-positive">
          Invitation sent.
        </span>
      ) : null}
    </div>
  );
}
