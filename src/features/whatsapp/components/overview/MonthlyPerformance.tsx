import { KpiBand } from "@/components/KpiBand";
import { SectionHeading } from "@/components/SectionHeading";
import type { MessageFunnel } from "../../overview-logic";

const n = (value: number) => value.toLocaleString("en-IN");

/**
 * This month's messaging as a funnel: Sent ≥ Delivered ≥ Read. "Delivered"
 * deliberately includes messages that were since read — WhatsApp statuses only
 * move forward, so a read message must not disappear from the delivered count
 * (see buildMessageFunnel). Failed and still-queued messages sit beside the
 * funnel, never inside it.
 */
export function MonthlyPerformance({
  funnel,
  truncated,
}: {
  /** null when this month's stats couldn't be loaded. */
  funnel: MessageFunnel | null;
  truncated: boolean;
}) {
  if (!funnel) {
    return (
      <div className="flex flex-col gap-3.5">
        <SectionHeading label="This month" />
        <p className="border-[1.5px] border-line px-3.5 py-3 text-[12px] text-mute">
          We couldn&apos;t load this month&apos;s message numbers just now. Refresh the page to try again.
        </p>
      </div>
    );
  }

  const aside = [
    funnel.pending > 0 ? `${n(funnel.pending)} waiting to send` : null,
    funnel.notSent > 0 ? `${n(funnel.notSent)} not sent (out of credits)` : null,
    truncated ? "Figures cover the most recent 30,000 messages" : null,
  ].filter((part): part is string => part !== null);

  return (
    <div className="flex flex-col gap-3.5">
      <SectionHeading label="This month" />
      <KpiBand
        minColumn="130px"
        hero={{ label: "Messages sent", value: n(funnel.sent), note: "Accepted by WhatsApp" }}
        items={[
          {
            label: "Delivered",
            value: n(funnel.delivered),
            note:
              funnel.deliveryRatePct !== null ? `Includes read · ${funnel.deliveryRatePct}% delivery rate` : "Includes read",
          },
          {
            label: "Read",
            value: n(funnel.read),
            note: funnel.readRatePct !== null ? `${funnel.readRatePct}% of delivered` : null,
          },
          {
            label: "Failed",
            value: n(funnel.failed),
            tone: funnel.failed > 0 ? "accent" : "default",
            note: funnel.failed > 0 ? "Couldn't be delivered" : null,
          },
        ]}
      />
      {funnel.isEmpty ? (
        <p className="text-[11.5px] text-mute">No messages sent yet this month.</p>
      ) : funnel.deliveryRatePct === null && funnel.attempted > 0 ? (
        <p className="text-[11.5px] text-mute">
          Delivery and read rates appear once WhatsApp starts reporting back on your messages.
        </p>
      ) : null}
      {aside.length > 0 ? <p className="text-[11.5px] text-mute">{aside.join(" · ")}</p> : null}
    </div>
  );
}
