"use client";
import { Select } from "@/components/Select";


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
        <Select aria-label="Country code"
defaultValue={String("+91")}
options={[({ value: String("+91"), label: "🇮🇳 +91" })]} />
        <input name="phone" type="tel" inputMode="numeric" autoComplete="tel" placeholder="Mobile number *" required className={FIELD} />
      </div>
      <input name="email" type="email" autoComplete="email" placeholder="Email (optional)" className={FIELD} />
      <div className="grid grid-cols-2 gap-2.5">
        <Select name="role"
value={String(role)}
onChange={(event) => setRole(event as typeof role)}
aria-label={"role"}
options={[({ value: String("staff"), label: "Staff" }), ({ value: String("trainer"), label: "Trainer" }), ({ value: String("owner"), label: "Owner" })]} />
        {role === "owner" ? (
          <span className="flex items-center border-[1.5px] border-line px-3 text-[11px] text-mute">All branches</span>
        ) : (
          <Select name="branchId"
required
defaultValue={String("")}
aria-label={"branchId"}
options={[...(branches.map((branch) => ({ value: String(branch.id), label: String(branch.name) })))]}
placeholder={"Pick a branch *"} />
        )}
      </div>
      {state.error ? <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">{state.error}</p> : null}
      <button type="submit" disabled={pending} className="flex items-center justify-center bg-ink py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-hi transition hover:bg-hi hover:text-ink disabled:opacity-60">
        <ButtonLabel icon={SendIcon} pending={pending}>{pending ? "Adding…" : "Add & Send WhatsApp Invite"}</ButtonLabel>
      </button>
    </form>
  );
}
