"use client";

import { useState } from "react";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { useToast } from "@/components/Toast";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { ConfirmIcon, SendIcon } from "@/core/ui/icons";
import { markExpiryReminderSent } from "../actions";
import { buildExpiredMessage, buildExpiringMessage, buildExpiryWatchWhatsAppLink, relativeDayLabel } from "../message";

export type ExpiryRowMember = {
  memberId: string;
  subscriptionId: string;
  name: string;
  avatarUrl: string | null;
  phone: string | null;
  planName: string | null;
  endDate: string;
  daysFromToday: number;
  sentToday: boolean;
  everSent: boolean;
  canRemind: boolean;
};

/**
 * One member in the Expiry Watch list. "Send WhatsApp reminder" always opens
 * the member's WhatsApp chat with the reminder text filled in, then marks the
 * row "Reminder sent" until tomorrow.
 */
export function ExpiryMemberRow({
  member,
  gymName,
  branchId,
  showDetails,
}: {
  member: ExpiryRowMember;
  gymName: string;
  branchId: string;
  /** Plan, date and "N days ago" under the name (hidden in the "Expires today" group). */
  showDetails: boolean;
}) {
  const toast = useToast();
  const [sentNow, setSentNow] = useState(false);
  const sent = member.sentToday || sentNow;
  const name = member.name || "Unnamed member";
  const endDateLabel = formatIsoDateForDisplay(member.endDate);

  function send() {
    if (!member.phone || sent) return;
    const first = member.name || "there";
    const message =
      member.daysFromToday < 0
        ? buildExpiredMessage(first, gymName, endDateLabel)
        : buildExpiringMessage(first, gymName, endDateLabel, member.daysFromToday);
    // Opened straight from the click so the browser doesn't block the tab.
    window.open(buildExpiryWatchWhatsAppLink(member.phone, message), "_blank", "noopener,noreferrer");
    setSentNow(true);
    void markExpiryReminderSent(member.subscriptionId).then((result) => {
      if (result.error) {
        setSentNow(false);
        toast.error(result.error);
      }
    });
  }

  const status = sent ? "sent" : member.canRemind ? "pending" : member.everSent ? "sent" : "none";

  return (
    <div className="flex flex-col gap-3 py-3.5">
      <Link
        href={`/dashboard/members/${member.memberId}?branch=${branchId}`}
        aria-label={`Open ${name}'s profile`}
        className="group flex min-w-0 items-center gap-3 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
      >
        <Avatar url={member.avatarUrl} name={name} size={40} preview={false} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[14px] font-bold group-hover:underline group-hover:underline-offset-2">{name}</span>
          {showDetails ? (
            <span className="truncate text-[11.5px] text-mute">
              {member.planName ?? "No plan"} · {endDateLabel} ·{" "}
              <span className={member.daysFromToday <= 3 ? "text-accent" : undefined}>{relativeDayLabel(member.daysFromToday)}</span>
            </span>
          ) : null}
          {status === "sent" ? (
            <span className="flex items-center gap-1 text-[11.5px] font-bold text-positive">
              <ConfirmIcon size={12} aria-hidden /> Reminder sent
            </span>
          ) : status === "pending" ? (
            <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-accent">
              <span aria-hidden className="inline-block h-1.5 w-1.5 bg-accent" /> Not sent yet
            </span>
          ) : (
            <span className="text-[11.5px] text-mute">No reminder sent</span>
          )}
        </span>
      </Link>

      {!sent && member.canRemind ? (
        member.phone ? (
          <Button variant="primary" icon={SendIcon} fullWidth onClick={send}>
            Send WhatsApp reminder
          </Button>
        ) : (
          <p className="text-[11.5px] text-mute">No phone number on file, so a reminder can&apos;t be sent.</p>
        )
      ) : null}
    </div>
  );
}
