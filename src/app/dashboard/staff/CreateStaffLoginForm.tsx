"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createStaffLogin, type CreateStaffLoginState } from "./actions";
import type { Database } from "@/core/db/database.types";
import { CopyRow } from "@/components/CopyRow";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { ButtonLabel } from "@/components/ButtonLabel";
import { AddIcon } from "@/core/ui/icons";
import { USERNAME_INPUT_PATTERN, USERNAME_RULE_HINT } from "@/core/auth/staff-login";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

const initialState: CreateStaffLoginState = { error: null, created: null };

export function CreateStaffLoginForm({ branches }: { branches: Branch[] }) {
  const [state, formAction, pending] = useActionState(createStaffLogin, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  const [role, setRole] = useState<"staff" | "trainer">("staff");

  useEffect(() => {
    if (wasPending.current && !pending && !state.error && !state.created) {
      formRef.current?.reset();
    }
    wasPending.current = pending;
  }, [pending, state.error, state.created]);

  if (state.created) {
    return (
      <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
        <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
          Login created
        </span>
        <p className="text-[12px] leading-relaxed text-mute">
          Share these with {state.created.role} however&apos;s easiest — WhatsApp, verbally, written down.
          <strong className="text-ink"> This password won&apos;t be shown again.</strong>
        </p>
        <CopyRow label="Username" value={state.created.username} />
        <CopyRow label="Temporary password" value={state.created.password} />
        <p className="text-[11px] leading-relaxed text-mute">
          They&apos;ll be asked to set their own password the first time they sign in.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="flex items-center justify-center gap-2 border-[1.5px] border-line py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] transition hover:border-ink active:scale-[0.97]"
        >
          <AddIcon size={ICON_SIZE.button} aria-hidden />
          Create another
        </button>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3 border-[1.5px] border-line p-4"
    >
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
        Create a login — no email needed
      </span>
      <p className="-mt-1 text-[11px] leading-relaxed text-mute">
        For staff or trainers without an email address. They sign in with a username and password
        you set now, instead of an emailed invite link.
      </p>

      <div className="grid grid-cols-2 gap-2.5">
        <input
          name="firstName"
          placeholder="First name *"
          // `key` is load-bearing: React resets an uncontrolled field once a
          // form Action completes, so re-keying on the echoed submission is
          // what avoids retyping all three fields to fix one. The field-name
          // prefix keeps sibling keys distinct — two adjacent inputs that both
          // key on an empty string collide, and React then mis-reconciles them
          // into duplicate nodes.
          key={`firstName:${state.values?.firstName ?? ""}`}
          defaultValue={state.values?.firstName ?? ""}
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          name="lastName"
          placeholder="Last name (optional)"
          key={`lastName:${state.values?.lastName ?? ""}`}
          defaultValue={state.values?.lastName ?? ""}
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </div>

      <input
        name="username"
        placeholder="Username, e.g. priya.branch1 *"
        key={`username:${state.values?.username ?? ""}`}
        defaultValue={state.values?.username ?? ""}
        autoCapitalize="none"
        autoCorrect="off"
        required
        pattern={USERNAME_INPUT_PATTERN}
        title={USERNAME_RULE_HINT}
        className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
      />

      <div className="grid grid-cols-2 gap-2.5">
        <select
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value as "staff" | "trainer")}
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        >
          <option value="staff">Staff</option>
          <option value="trainer">Trainer</option>
        </select>

        <select
          name="branchId"
          required
          defaultValue=""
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
      </div>

      {state.error ? (
        <p className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
          {state.error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="flex items-center justify-center bg-ink py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        <ButtonLabel icon={AddIcon} pending={pending}>
          {pending ? "Creating…" : "Create login"}
        </ButtonLabel>
      </button>
    </form>
  );
}
