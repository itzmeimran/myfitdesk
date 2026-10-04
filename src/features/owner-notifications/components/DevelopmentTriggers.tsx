"use client";

import { SendIcon } from "@/core/ui/icons";
import { Button } from "@/components/Button";
import { useActionState } from "react";
import {
  triggerOwnerNotificationForDevelopment,
  type DevelopmentTriggerState,
} from "../actions";
import type { OwnerNotificationType } from "../config";

const initialState: DevelopmentTriggerState = { error: null };

function Trigger({ type, label }: { type: OwnerNotificationType; label: string }) {
  const [state, action, pending] = useActionState(triggerOwnerNotificationForDevelopment, initialState);
  return (
    <form action={action} className="flex flex-col gap-1.5">
      <input type="hidden" name="notificationType" value={type} />
      <Button type="submit" variant="secondary" size="sm" icon={SendIcon} pending={pending} pendingLabel="Queueing…">
        {label}
      </Button>
      {state.error ? <span className="text-[10px] text-accent">{state.error}</span> : null}
      {state.queued ? <span className="text-[10px] text-positive">Queued for the worker.</span> : null}
    </form>
  );
}

export function DevelopmentTriggers() {
  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-dashed border-line p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">Development-only triggers</span>
      <div className="grid gap-2 sm:grid-cols-2">
        <Trigger type="daily_breif" label="Send Daily Brief Now" />
        <Trigger type="subscription_expiry_reminder" label="Simulate Subscription Expiry" />
        <Trigger type="owner_inactivity_reminder" label="Simulate Owner Inactivity" />
        <Trigger type="whatsapp_credits_low" label="Simulate Low Credit" />
      </div>
    </div>
  );
}
