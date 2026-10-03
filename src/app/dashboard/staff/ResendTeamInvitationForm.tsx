"use client";

import { useActionState } from "react";
import { ButtonLabel } from "@/components/ButtonLabel";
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
        <button
          type="submit"
          disabled={pending}
          aria-label={pending ? "Sending invitation" : "Resend WhatsApp invite"}
          className="press-scale inline-flex items-center justify-center border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-mute transition hover:border-ink hover:text-ink disabled:pointer-events-none disabled:opacity-60"
        >
          <ButtonLabel icon={SendIcon} pending={pending}>
            {pending ? "Sending…" : (
              <><span className="sm:hidden">Resend</span><span className="hidden sm:inline">Resend WhatsApp Invite</span></>
            )}
          </ButtonLabel>
        </button>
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
