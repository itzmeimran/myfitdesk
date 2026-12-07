"use client";

import { useState } from "react";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { useToast } from "@/components/Toast";
import { formatIsoDateForDisplay } from "@/core/dates/add-days";
import { ConfirmIcon, SendIcon } from "@/core/ui/icons";
import { clearExpiryPages } from "../page-cache";
import { markExpiryReminderOpened } from "../actions";
import { strongerExpiryReminderEvidence, type ExpiryReminderEvidence } from "../evidence";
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
  todayEvidence: ExpiryReminderEvidence;
  everEvidence: ExpiryReminderEvidence;
  canRemind: boolean;
};

/**
 * One member in the Expiry Watch list. The free action opens a prefilled chat;
 * only persisted WhatsApp message rows may claim queue or delivery progress.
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
  const [openedNow, setOpenedNow] = useState(false);
  const name = member.name || "Unnamed member";
  const endDateLabel = formatIsoDateForDisplay(member.endDate);

  function openWhatsApp() {
    if (!member.phone) return;
    const first = member.name || "there";
    const message =
      member.daysFromToday < 0
        ? buildExpiredMessage(first, gymName, endDateLabel)
        : buildExpiringMessage(first, gymName, endDateLabel, member.daysFromToday);
    // Opened straight from the click so the browser doesn't block the tab.
    window.open(buildExpiryWatchWhatsAppLink(member.phone, message), "_blank", "noopener,noreferrer");
    setOpenedNow(true);
    void markExpiryReminderOpened(member.subscriptionId).then((result) => {
      if (result.error) {
        setOpenedNow(false);
        toast.error(result.error);
      } else {
        clearExpiryPages();
      }
    });
  }

  const todayEvidence = openedNow
    ? strongerExpiryReminderEvidence(member.todayEvidence, "opened")
    : member.todayEvidence;
  const evidence = todayEvidence !== "none" ? todayEvidence : member.canRemind ? "none" : member.everEvidence;
  const sendInProgress = todayEvidence === "queued" || todayEvidence === "sent" || todayEvidence === "delivered";

  return (
    <div className="flex flex-col gap-3 py-3.5">
      <Link
        prefetch={false}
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
          {evidence === "delivered" ? (
            <span className="flex items-center gap-1 text-[11.5px] font-bold text-positive">
              <ConfirmIcon size={12} aria-hidden /> Delivered
            </span>
          ) : evidence === "sent" ? (
            <span className="flex items-center gap-1 text-[11.5px] font-bold text-positive">
              <ConfirmIcon size={12} aria-hidden /> Sent
            </span>
          ) : evidence === "queued" ? (
            <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-accent">
              <span aria-hidden className="inline-block h-1.5 w-1.5 bg-accent" /> Queued
            </span>
          ) : evidence === "opened" ? (
            <span className="text-[11.5px] font-bold text-mute">WhatsApp opened</span>
          ) : evidence === "failed" ? (
            <span className="text-[11.5px] font-bold text-accent">Failed</span>
          ) : member.canRemind ? (
            <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-accent">
              <span aria-hidden className="inline-block h-1.5 w-1.5 bg-accent" /> Not sent yet
            </span>
          ) : (
            <span className="text-[11.5px] text-mute">No reminder sent</span>
          )}
        </span>
      </Link>

      {!sendInProgress && member.canRemind ? (
        member.phone ? (
          <Button variant="primary" icon={SendIcon} fullWidth onClick={openWhatsApp}>
            {todayEvidence === "opened" ? "Open WhatsApp again" : "Open WhatsApp reminder"}
          </Button>
        ) : (
          <p className="text-[11.5px] text-mute">No phone number on file, so a reminder can&apos;t be sent.</p>
        )
      ) : null}
    </div>
  );
}
