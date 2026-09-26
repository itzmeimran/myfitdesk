"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { addTeamMember, type AddTeamMemberState } from "./actions";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SendIcon } from "@/core/ui/icons";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];
const initialState: AddTeamMemberState = { error: null, warning: null, created: false };
const FIELD = "w-full border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink";

export function AddTeamMemberForm({ branches, onSuccess }: { branches: Branch[]; onSuccess: () => void }) {
  const [state, action, pending] = useActionState(addTeamMember, initialState);
  const [role, setRole] = useState<"owner" | "staff" | "trainer">("staff");
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && state.created && !state.warning) onSuccess();
    wasPending.current = pending;
  }, [pending, state.created, state.warning, onSuccess]);

  if (state.created && state.warning) {
    return (
      <div className="flex flex-col gap-3">
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-3 text-[12px] font-medium text-accent">{state.warning}</p>
        <p className="text-[11.5px] leading-relaxed text-mute">The pending account is saved. Use “Resend WhatsApp Invite” from the team list when delivery is available.</p>
        <button type="button" onClick={onSuccess} className="bg-ink py-3 text-[11px] font-bold uppercase tracking-[0.1em] text-hi">View team member</button>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5">
        <input name="firstName" placeholder="First name *" required className={FIELD} />
        <input name="lastName" placeholder="Last name" className={FIELD} />
      </div>
      <div className="grid grid-cols-[88px_1fr] gap-2.5">
        <select aria-label="Country code" defaultValue="+91" className={FIELD}><option value="+91">🇮🇳 +91</option></select>
        <input name="phone" type="tel" inputMode="numeric" autoComplete="tel" placeholder="Mobile number *" required className={FIELD} />
      </div>
      <input name="email" type="email" autoComplete="email" placeholder="Email (optional)" className={FIELD} />
      <div className="grid grid-cols-2 gap-2.5">
        <select name="role" value={role} onChange={(event) => setRole(event.target.value as typeof role)} className={FIELD}>
          <option value="staff">Staff</option><option value="trainer">Trainer</option><option value="owner">Owner</option>
        </select>
        {role === "owner" ? (
          <span className="flex items-center border-[1.5px] border-line px-3 text-[11px] text-mute">All branches</span>
        ) : (
          <select name="branchId" required defaultValue="" className={FIELD}>
            <option value="" disabled>Pick a branch *</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        )}
      </div>
      {state.error ? <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{state.error}</p> : null}
      <button type="submit" disabled={pending} className="flex items-center justify-center bg-ink py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-hi transition hover:bg-hi hover:text-ink disabled:opacity-60">
        <ButtonLabel icon={SendIcon} pending={pending}>{pending ? "Adding…" : "Add & Send WhatsApp Invite"}</ButtonLabel>
      </button>
    </form>
  );
}
