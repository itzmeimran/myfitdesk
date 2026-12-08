"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmIcon, EmailIcon } from "@/core/ui/icons";
import { ownerEmailAction } from "./owner-email-actions";

export function OwnerEmailVerification({ org, email, verified }: { org: string; email: string; verified: boolean }) {
  const [message, action, pending] = useActionState(ownerEmailAction.bind(null, org), "");
  return <section id="owner-email" className="border border-line bg-paper p-4 text-sm">
    <h2 className="font-bold">Owner email</h2>
    <p>{email} · {verified ? "Verified" : "Unverified"}</p>
    {verified ? null : <fieldset disabled={pending} className="mt-3 flex flex-wrap items-end gap-3">
      <form action={action}>
        <input type="hidden" name="operation" value="send" />
        <SubmitButton icon={EmailIcon} variant="secondary" pendingLabel="Sending…">Send email code</SubmitButton>
      </form>
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="operation" value="verify" />
        <label className="flex flex-col gap-1">Email verification code
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
            required className="w-32 border border-line bg-paper p-2 outline-none focus:border-accent" />
        </label>
        <SubmitButton icon={ConfirmIcon} variant="primary" pendingLabel="Verifying…">Verify email</SubmitButton>
      </form>
    </fieldset>}
    <p role="status">{message}</p>
  </section>;
}
