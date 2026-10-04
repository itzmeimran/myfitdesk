"use client";

import { RefreshIcon } from "@/core/ui/icons";
import { useState } from "react";
import { AsyncButton } from "@/components/AsyncButton";
import { retryGatewayEvent } from "@/app/dashboard/settings/gateway-event-actions";
import type { UnresolvedGatewayEvent } from "@/features/settings/queries";

/**
 * The owner-facing half of audit finding M-12: gateway webhook events that
 * were received and verified but failed to settle their payment, with the
 * gateway's own reason and a button to run each one again.
 *
 * Before this, the only record of such a failure was `processing_error` on
 * a row in a table with no RLS policies for any client role, which no screen
 * read — so a member's payment could sit pending indefinitely with the
 * explanation permanently out of reach.
 *
 * Renders nothing when there is nothing wrong. That is deliberate rather
 * than an empty state: most gyms have no gateway connected at all (the
 * connect card is currently hidden from Settings), and a permanent "0
 * problems" panel would be noise on every one of their Settings pages.
 */
export function GatewayEventsCard({ events }: { events: UnresolvedGatewayEvent[] }) {
  const [resolved, setResolved] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const outstanding = events.filter((event) => !resolved[event.id]);
  if (events.length === 0) return null;

  return (
    <div className="flex flex-col gap-3 border-[1.5px] border-accent p-4">
      <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-accent">
        Payment confirmations needing attention
      </span>
      <p className="text-[11.5px] leading-relaxed text-mute">
        {outstanding.length > 0
          ? "Your payment gateway told us about these, but we couldn't finish recording them. The payments they refer to are still pending."
          : "All of these have now been processed."}
      </p>

      {events.map((event) => {
        const note = resolved[event.id];
        const error = errors[event.id];
        return (
          <div key={event.id} className="flex flex-col gap-1.5 border-[1.5px] border-line px-3 py-2.5">
            <span className="text-[12px] font-bold">Payment confirmation</span>
            <span className="text-[11px] text-mute">
              {event.provider === "razorpay" ? "Razorpay" : "PhonePe"} · {formatReceived(event.receivedAt)}
            </span>
            {event.processingError ? (
              <span className="text-[12px] leading-relaxed text-accent">We couldn't finish recording this payment. Check again or contact support.</span>
            ) : null}
            {note ? <span className="text-[11px] font-bold leading-relaxed">{note}</span> : null}
            {error ? <span className="text-[11px] leading-relaxed text-accent">{error}</span> : null}
            {!note ? (
              <AsyncButton
                variant="secondary"
                size="sm"
                icon={RefreshIcon}
                pendingLabel="Retrying…"
                className="mt-1"
                onClick={async () => {
                  const result = await retryGatewayEvent(event.id);
                  if (result.error) {
                    setErrors((prev) => ({ ...prev, [event.id]: "Couldn't confirm this payment yet. Contact support if it continues." }));
                    return;
                  }
                  setErrors((prev) => {
                    const next = { ...prev };
                    delete next[event.id];
                    return next;
                  });
                  setResolved((prev) => ({ ...prev, [event.id]: "Payment confirmation checked successfully." }));
                }}
              >
                Check again
              </AsyncButton>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function formatReceived(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}
