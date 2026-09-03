"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createStaffLogin, type CreateStaffLoginState } from "./actions";
import type { Database } from "@/core/db/database.types";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

const initialState: CreateStaffLoginState = { error: null, created: null };

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex items-center justify-between gap-2.5 border-[1.5px] border-ink bg-paper px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[9px] font-bold uppercase tracking-[0.13em] text-mute">{label}</span>
        <span className="truncate font-mono text-[13px] font-bold">{value}</span>
      </div>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Clipboard access can be blocked (e.g. non-secure context) —
            // the value is still visible on screen to copy by hand.
          }
        }}
        className="flex-shrink-0 border-[1.5px] border-line px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em] transition hover:border-accent hover:text-accent active:scale-[0.97]"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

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
          className="border-[1.5px] border-line py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] transition hover:border-ink active:scale-[0.97]"
        >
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
          placeholder="First name"
          required
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
        <input
          name="lastName"
          placeholder="Last name (optional)"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] outline-none focus:border-ink"
        />
      </div>

      <input
        name="username"
        placeholder="Username, e.g. priya.branch1"
        autoCapitalize="none"
        autoCorrect="off"
        required
        pattern="[a-zA-Z0-9._-]{3,32}"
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
            Pick a branch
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
        className="bg-ink py-3 text-[12px] font-bold uppercase tracking-[0.12em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.97] disabled:pointer-events-none disabled:opacity-60"
      >
        {pending ? "Creating…" : "Create login"}
      </button>
    </form>
  );
}
