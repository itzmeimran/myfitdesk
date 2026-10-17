"use client";

import { Button } from "@/components/Button";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendExpiryWatchReminder } from "@/features/expiry-watch/actions";
import { useToast } from "@/components/Toast";
import { WhatsAppIcon, ConfirmIcon } from "@/core/ui/icons";
import { todayIsoInTimeZone } from "@/core/membership/status";

/**
 * A real WhatsApp API send, distinct from the wa.me deep link beside it.
 * The server supplies today's verified/manual completion. A successful
 * API response is shown separately as Accepted while delivery is pending.
 * Acceptance expires with the local day and subscription identity.
 */
export function SendReminderButton({
  memberId,
  subscriptionId,
  kind,
  initialSent,
}: {
  memberId: string;
  subscriptionId: string;
  kind: "expired" | "expiring";
  initialSent: boolean;
}) {
  const toast = useToast();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [acceptedStage,setAcceptedStage] = useState<string | null>(null);
  const stageKey=`${subscriptionId}:${todayIsoInTimeZone("Asia/Kolkata")}`;
  const accepted=acceptedStage===stageKey;

  async function handleClick() {
    if (pending) return;
    setPending(true);
    try {
      const result = await sendExpiryWatchReminder(memberId, subscriptionId, kind);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setAcceptedStage(stageKey);
      toast.success("WhatsApp accepted the reminder. Delivery is still pending.");
      router.refresh();
    } catch {
      toast.error("Couldn't send this WhatsApp message. Please try again.");
    } finally {
      setPending(false);
    }
  }

  if (initialSent || accepted) {
    return (
      <span className="flex flex-shrink-0 items-center gap-1.5 border-[1.5px] border-line px-3 py-2 text-[11px] font-bold text-mute">
        <ConfirmIcon size={13} aria-hidden className="text-accent" />
        {initialSent ? "Sent" : "Accepted"}
      </span>
    );
  }

  return (
    <Button variant="secondary" size="sm" icon={WhatsAppIcon} onClick={handleClick} pending={pending} pendingLabel="Sending…">
      Send
    </Button>
  );
}
