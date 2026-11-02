"use client";
import { Button } from "@/components/Button";
import { PhoneInputIN } from "@/components/PhoneInputIN";
import { useActionState } from "react";
import { updateStaffProfile, type UpdateStaffMemberState } from "./actions";
import { SaveIcon } from "@/core/ui/icons";

const initialState: UpdateStaffMemberState = { error: null };
const FIELD = "w-full border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

/** Name and mobile. Role, branch and permissions are the form below. */
export function EditStaffDetailsForm({
  membershipId,
  defaultFirstName,
  defaultLastName,
  defaultPhone,
  invitePending,
}: {
  membershipId: string;
  defaultFirstName: string;
  defaultLastName: string;
  defaultPhone: string;
  invitePending: boolean;
}) {
  const [state, formAction, pending] = useActionState(updateStaffProfile, initialState);
  const saved = !pending && state.ok && !state.error;

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="membershipId" value={membershipId} />
      <div className="grid grid-cols-2 gap-2.5">
        <input name="firstName" defaultValue={defaultFirstName} placeholder="First name *" required className={FIELD} />
        <input name="lastName" defaultValue={defaultLastName} placeholder="Last name" className={FIELD} />
      </div>
      <div className="flex">
        <PhoneInputIN name="phone" defaultValue={defaultPhone} required />
      </div>
      {invitePending ? (
        <p className="text-[11.5px] leading-relaxed text-mute">
          The invite already went to the old number. After changing it, use “Resend WhatsApp Invite” on the team list.
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}
      {saved ? <p role="status" className="text-[12px] font-medium text-positive">Details saved.</p> : null}
      <Button type="submit" variant="primary" fullWidth icon={SaveIcon} pending={pending} pendingLabel="Saving…">
        Save details
      </Button>
    </form>
  );
}
