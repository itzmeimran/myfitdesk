"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { AsyncButton } from "@/components/AsyncButton";
import { CancelIcon, SendIcon } from "@/core/ui/icons";
import { cancelSmartAccessRequest, requestSmartAccess, type SmartAccessRequestState } from "../actions";

const initialState: SmartAccessRequestState = { error: null };

export function RequestSmartAccessForm({ label = "Request Smart Access" }: { label?: string }) {
  const [state, formAction, pending] = useActionState(requestSmartAccess, initialState);
  const [note, setNote] = useState("");
  return (
    <form action={formAction} className="flex flex-col gap-2.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">
          Note for MyFitDesk <span className="font-normal normal-case tracking-normal">— optional</span>
        </span>
        <textarea
          name="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder="e.g. Device model, number of doors, best time to call"
          className="border-[1.5px] border-line bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink"
        />
      </label>
      {state.error ? <p className="text-[12px] font-medium text-accent">{state.error}</p> : null}
      <Button type="submit" variant="primary" icon={SendIcon} pending={pending} pendingLabel="Sending…" className="sm:w-auto sm:self-start" fullWidth>
        {label}
      </Button>
    </form>
  );
}

export function CancelSmartAccessRequestButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <AsyncButton
        variant="text"
        size="sm"
        icon={CancelIcon}
        pendingLabel="Cancelling…"
        onClick={async () => {
          const result = await cancelSmartAccessRequest(requestId);
          setError(result.error);
          if (!result.error) router.refresh();
        }}
      >
        Cancel request
      </AsyncButton>
      {error ? <p className="text-[12px] font-medium text-accent">{error}</p> : null}
    </div>
  );
}
