"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { sendExpiryWatchReminder } from "@/features/expiry-watch/actions";
import { useToast } from "@/components/Toast";
import { ButtonLabel } from "@/components/ButtonLabel";
import { WhatsAppIcon, ConfirmIcon } from "@/core/ui/icons";

/**
 * A real WhatsApp API send, distinct from the wa.me deep link beside it.
 * `sent` starts from the server-computed truth (listExpiryWatchMembers'
 * whatsAppSent) and only ever moves forward client-side after a genuine
 * success — a failure leaves the button clickable again rather than lying
 * about what happened. Sending never removes this row or navigates away:
 * the member stays on Expiry Watch until they actually pay/renew, exactly
 * as the rest of this page already behaves.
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
  const [sent, setSent] = useState(initialSent);

  async function handleClick() {
    if (pending) return;
    setPending(true);
    try {
      const result = await sendExpiryWatchReminder(memberId, subscriptionId, kind);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setSent(true);
      toast.success("WhatsApp message sent.");
      router.refresh();
    } catch {
      toast.error("Couldn't send this WhatsApp message. Please try again.");
    } finally {
      setPending(false);
    }
  }

  if (sent) {
    return (
      <span className="flex flex-shrink-0 items-center gap-1.5 border-[1.5px] border-line px-3 py-2 text-[11px] font-bold text-mute">
        <ConfirmIcon size={13} aria-hidden className="text-accent" />
        Sent
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending}
      className="flex flex-shrink-0 items-center gap-1.5 border-[1.5px] border-ink px-3 py-2 text-[11px] font-bold text-ink transition-colors hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-60"
    >
      <ButtonLabel icon={WhatsAppIcon} pending={pending}>
        {pending ? "Sending…" : "Send"}
      </ButtonLabel>
    </button>
  );
}
