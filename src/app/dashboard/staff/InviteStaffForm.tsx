"use client";
import { Select } from "@/components/Select";


import { useActionState, useEffect, useRef, useState } from "react";
import { inviteStaff, type InviteStaffState } from "./actions";
import type { Database } from "@/core/db/database.types";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SendIcon } from "@/core/ui/icons";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

const initialState: InviteStaffState = { error: null };

export function InviteStaffForm({ branches }: { branches: Branch[] }) {
  const [state, formAction, pending] = useActionState(inviteStaff, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [role, setRole] = useState<"owner" | "staff" | "trainer">("staff");

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      formRef.current?.reset();
      setRole("staff");
    }
    wasPending.current = pending;
  }, [pending, state.error]);

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3 border-[1.5px] border-line p-4"
    >
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Invite staff
      </span>

      <input
        name="email"
        type="email"
        placeholder="Email address *"
        required
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

      <div className="grid grid-cols-2 gap-2.5">
        <Select name="role"
value={String(role)}
onChange={(e) => setRole(e as "owner" | "staff" | "trainer")}
aria-label={"role"}
options={[({ value: String("staff"), label: "Staff" }), ({ value: String("trainer"), label: "Trainer" }), ({ value: String("owner"), label: "Owner" })]} />

        {role !== "owner" ? (
          <Select name="branchId"
required
defaultValue={String("")}
aria-label={"branchId"}
options={[...(branches.map((b) => (
              ({ value: String(b.id), label: String(b.name) })
            )))]}
placeholder={"Pick a branch *"} />
        ) : (
          <span className="flex items-center px-3 text-[11px] text-mute">Org-wide access</span>
        )}
      </div>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center bg-hi py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-ink transition hover:bg-ink hover:text-hi active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={SendIcon} pending={pending}>
          {pending ? "Sending…" : "Send invite"}
        </ButtonLabel>
      </button>
    </form>
  );
}
