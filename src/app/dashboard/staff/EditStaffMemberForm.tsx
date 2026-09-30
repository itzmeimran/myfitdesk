"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { updateStaffMember, type UpdateStaffMemberState } from "./actions";
import type { Database } from "@/core/db/database.types";
import { ButtonLabel } from "@/components/ButtonLabel";
import { SaveIcon } from "@/core/ui/icons";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

const initialState: UpdateStaffMemberState = { error: null };

export function EditStaffMemberForm({
  membershipId,
  defaultRole,
  defaultBranchId,
  defaultCanRecordPayments,
  defaultCanEditPayments,
  defaultCanVoidPayments,
  branches,
  onSuccess,
}: {
  membershipId: string;
  defaultRole: "owner" | "staff" | "trainer";
  defaultBranchId: string | null;
  defaultCanRecordPayments: boolean;
  defaultCanEditPayments: boolean;
  defaultCanVoidPayments: boolean;
  branches: Branch[];
  onSuccess?: () => void;
}) {
  const [state, formAction, pending] = useActionState(updateStaffMember, initialState);
  const wasPending = useRef(false);
  const [role, setRole] = useState<"owner" | "staff" | "trainer">(defaultRole);

  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      onSuccess?.();
    }
    wasPending.current = pending;
  }, [pending, state.error, onSuccess]);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="membershipId" value={membershipId} />

      <select
        name="role"
        value={role}
        onChange={(e) => setRole(e.target.value as "owner" | "staff" | "trainer")}
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      >
        <option value="staff">Staff</option>
        <option value="trainer">Trainer</option>
        <option value="owner">Owner</option>
      </select>

      {role !== "owner" ? (
        <select
          name="branchId"
          required
          defaultValue={defaultBranchId ?? ""}
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        >
          <option value="" disabled>
            Pick a branch *
          </option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      ) : (
        <span className="flex items-center px-3 text-[11px] text-mute">Org-wide access</span>
      )}

      {role === "staff" ? (
        <fieldset className="flex flex-col gap-2 border-[1.5px] border-line p-3">
          <legend className="px-1 text-[9px] font-bold uppercase tracking-[0.12em] text-mute">
            Payment permissions
          </legend>
          {[
            ["canRecordPayments", "Record payments", defaultCanRecordPayments],
            ["canEditPayments", "Edit recorded payments", defaultCanEditPayments],
            ["canVoidPayments", "Void payments", defaultCanVoidPayments],
          ].map(([name, label, checked]) => (
            <label key={String(name)} className="flex items-center gap-2 text-[12px] text-ink">
              <input
                type="checkbox"
                name={String(name)}
                value="1"
                defaultChecked={Boolean(checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              {String(label)}
            </label>
          ))}
        </fieldset>
      ) : null}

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
        <ButtonLabel icon={SaveIcon} pending={pending}>
          {pending ? "Saving…" : "Save changes"}
        </ButtonLabel>
      </button>
    </form>
  );
}
