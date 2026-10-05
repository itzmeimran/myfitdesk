"use client";

import { useState } from "react";
import Link from "next/link";
import type { OverviewActivityItem } from "@/features/dashboard/activity";
import { NextIcon, NextPageIcon, RefreshIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { NOTIFICATION_ICONS, NOTIFICATION_ICON_FALLBACK } from "@/features/notifications/notification-icons";
import type { NotificationType } from "@/features/notifications/create-notification";
import { markNotificationRead } from "@/features/notifications/actions";

function timeAgo(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Opening a record marks all of its grouped notifications read for this
 * viewer, through the same action and realtime read marks as history. */
export function RecentActivity({ items, href }: { items: OverviewActivityItem[]; href: string }) {
  const [openedIds, setOpenedIds] = useState<Set<string>>(() => new Set());
  if (items.length === 0) return null;

  function openActivity(item: OverviewActivityItem) {
    if (!item.unread || openedIds.has(item.id)) return;
    setOpenedIds((previous) => new Set(previous).add(item.id));
    void Promise.all(item.ids.map((id) => markNotificationRead(id))).catch(() => {
      setOpenedIds((previous) => {
        const next = new Set(previous);
        next.delete(item.id);
        return next;
      });
    });
  }

  return (
    <section aria-labelledby="recent-activity-heading" className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2.5">
        <h2 id="recent-activity-heading" className="text-[10px] font-bold uppercase tracking-[0.14em]">Recent activity</h2>
        <Link href={href} className="flex min-h-11 items-center gap-1.5 text-[11px] font-bold text-accent outline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ink">
          View all <NextIcon size={ICON_SIZE.button} aria-hidden />
        </Link>
      </div>
      <ul className="flex flex-col border-[1.5px] border-line">
        {items.map((item) => {
          const unread = item.unread && !openedIds.has(item.id);
          const Icon = item.title === "Membership renewed" ? RefreshIcon
            : NOTIFICATION_ICONS[item.type as NotificationType] ?? NOTIFICATION_ICON_FALLBACK;
          const rowClass = `flex min-h-16 w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors sm:gap-3 sm:px-3.5 ${unread ? "bg-hi/10" : ""}`;
          const content = (
            <>
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center bg-sand text-mute">
                <Icon size={ICON_SIZE.nav} aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="break-words text-[12.5px] font-bold leading-snug">{item.title}</span>
                {item.subtitle ? <span className="break-words text-[11.5px] leading-snug text-mute">{item.subtitle}</span> : null}
                {item.secondaryLabel ? <span className="break-words text-[10.5px] leading-snug text-mute">{item.secondaryLabel}</span> : null}
              </span>
              <span className="flex shrink-0 flex-col items-end gap-2 pt-0.5">
                <time dateTime={item.createdAt} suppressHydrationWarning className="whitespace-nowrap text-[10px] leading-snug text-mute">{timeAgo(item.createdAt)}</time>
                <span className="flex min-h-4 items-center gap-1.5">
                  {unread ? <span title="Unread activity" className="h-1.5 w-1.5 rounded-full bg-accent"><span className="sr-only">Unread activity</span></span> : null}
                  {item.href ? <NextPageIcon size={ICON_SIZE.button} className="text-mute" aria-hidden /> : null}
                </span>
              </span>
            </>
          );
          return (
            <li key={item.id} className="border-b border-line last:border-b-0">
              {item.href ? (
                <Link href={item.href} onClick={() => openActivity(item)} className={`${rowClass} outline-offset-[-3px] hover:bg-sand/40 active:bg-sand focus-visible:outline-2 focus-visible:outline-ink`}>
                  {content}
                </Link>
              ) : <div className={rowClass}>{content}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
