"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { WhatsAppMessageRow } from "@/features/whatsapp/queries";
import { ORIGIN_LABEL, STATUS_LABEL } from "@/features/whatsapp/message-labels";
import { MessageDetailSheet } from "./MessageDetailSheet";
import {
  NextPageIcon,
  PrevPageIcon,
  SpinnerIcon,
  WhatsAppIcon,
} from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { EmptyState } from "@/components/EmptyState";
import { useNavigationPending } from "@/components/NavigationPending";
import { whatsappMessageStatusStyle } from "@/core/ui/status-style";

type MessageHistoryListProps = {
  date: string;
  messages: WhatsAppMessageRow[];
  page: number;
  pageSize: number;
  timeZone: string;
  total: number;
};

/**
 * A compact daily message table. Mobile gets tap-friendly stacked records;
 * `sm` and wider gets a real table with the same four facts in the same
 * order. Details remain one tap/click away without making the dense view
 * carry every audit field.
 */
export function MessageHistoryList({
  date,
  messages,
  page,
  pageSize,
  timeZone,
  total,
}: MessageHistoryListProps) {
  const dateLabel = formatDate(date);

  return (
    <div className="fade-in overflow-hidden border-[1.5px] border-line bg-paper">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[1.5px] border-line px-3.5 py-3 sm:px-4">
        <div>
          <h2 className="text-[13px] font-bold text-ink">{dateLabel}</h2>
          <p className="mt-0.5 text-[10.5px] text-mute">Latest activity first</p>
        </div>
        <span className="bg-sand px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-mute">
          {total} message{total === 1 ? "" : "s"}
        </span>
      </div>

      {messages.length === 0 ? (
        <EmptyState
          icon={WhatsAppIcon}
          padding="md"
          className="border-0"
          title={`No messages on ${dateLabel}`}
          body="Try another date or choose a different status."
        />
      ) : (
        <>
          <div className="flex flex-col divide-y divide-line/70 sm:hidden">
            {messages.map((message) => (
              <MobileMessage key={message.id} message={message} timeZone={timeZone} />
            ))}
          </div>

          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="bg-sand/60">
                  <HeaderCell>Recipient</HeaderCell>
                  <HeaderCell>Message</HeaderCell>
                  <HeaderCell>Status</HeaderCell>
                  <HeaderCell align="right">Time</HeaderCell>
                </tr>
              </thead>
              <tbody>
                {messages.map((message) => (
                  <DesktopMessage key={message.id} message={message} timeZone={timeZone} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <HistoryPager page={page} pageSize={pageSize} total={total} />
    </div>
  );
}

function HeaderCell({ children, align = "left" }: { children: React.ReactNode; align?: "left" | "right" }) {
  return (
    <th
      scope="col"
      className={`border-b-[1.5px] border-line px-3.5 py-2.5 text-[9.5px] font-bold uppercase tracking-[0.11em] text-mute ${
        align === "right" ? "text-right" : "text-left"
      }`}
    >
      {children}
    </th>
  );
}

function DesktopMessage({ message, timeZone }: { message: WhatsAppMessageRow; timeZone: string }) {
  const { badgeClass, rowTintClass, icon: StatusIcon } = whatsappMessageStatusStyle(message.status);

  return (
    <tr className={`border-b border-line/70 last:border-0 hover:bg-sand/30 ${rowTintClass}`}>
      <td className="max-w-[220px] px-3.5 py-3 align-middle">
        <p className="truncate text-[12.5px] font-semibold text-ink">{message.memberName ?? "Unknown recipient"}</p>
        <p className="mt-0.5 truncate font-mono text-[10px] text-mute">{message.phoneNumberE164}</p>
      </td>
      <td className="max-w-[340px] px-3.5 py-3 align-middle">
        <MessageDetailSheet
          message={message}
          className="group block w-full min-w-0 text-left outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
        >
          <span className="block truncate text-[12px] font-semibold text-ink underline-offset-2 group-hover:underline">
            {messageLabel(message.templateName)}
          </span>
          <span className="mt-0.5 block truncate text-[10.5px] text-mute">
            {message.status === "failed" && message.errorMessage ? message.errorMessage : ORIGIN_LABEL[message.origin]}
          </span>
        </MessageDetailSheet>
      </td>
      <td className="px-3.5 py-3 align-middle">
        <span
          className={`inline-flex items-center gap-1 whitespace-nowrap px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.06em] ${badgeClass}`}
        >
          <StatusIcon size={ICON_SIZE.badge} aria-hidden />
          {STATUS_LABEL[message.status]}
        </span>
      </td>
      <td className="whitespace-nowrap px-3.5 py-3 text-right align-middle text-[11.5px] font-medium tabular-nums text-mute">
        {formatTime(message.createdAt, timeZone)}
      </td>
    </tr>
  );
}

function MobileMessage({ message, timeZone }: { message: WhatsAppMessageRow; timeZone: string }) {
  const { badgeClass, rowTintClass, icon: StatusIcon } = whatsappMessageStatusStyle(message.status);

  return (
    <MessageDetailSheet
      message={message}
      className={`flex w-full flex-col gap-2.5 px-3.5 py-3 text-left transition-colors hover:bg-sand/30 ${rowTintClass}`}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-[12.5px] font-semibold text-ink">
            {message.memberName ?? message.phoneNumberE164}
          </span>
          {message.memberName ? (
            <span className="mt-0.5 block truncate font-mono text-[10px] text-mute">{message.phoneNumberE164}</span>
          ) : null}
        </span>
        <span
          className={`inline-flex flex-shrink-0 items-center gap-1 px-2 py-1 text-[9.5px] font-bold uppercase tracking-[0.06em] ${badgeClass}`}
        >
          <StatusIcon size={ICON_SIZE.badge} aria-hidden />
          {STATUS_LABEL[message.status]}
        </span>
      </span>
      <span className="flex items-end justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-[11.5px] font-semibold text-ink">{messageLabel(message.templateName)}</span>
          <span className="mt-0.5 block truncate text-[10px] text-mute">{ORIGIN_LABEL[message.origin]}</span>
        </span>
        <span className="flex-shrink-0 text-[10.5px] font-medium tabular-nums text-mute">
          {formatTime(message.createdAt, timeZone)}
        </span>
      </span>
    </MessageDetailSheet>
  );
}

function HistoryPager({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { pendingHref, navigate } = useNavigationPending();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  function hrefFor(nextPage: number) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "history");
    if (nextPage <= 1) params.delete("page");
    else params.set("page", String(nextPage));
    return `${pathname}?${params.toString()}`;
  }

  const prevHref = hrefFor(Math.max(1, page - 1));
  const nextHref = hrefFor(Math.min(pages, page + 1));
  const paging = pendingHref === prevHref || pendingHref === nextHref;
  const buttonClass =
    "press-scale flex h-8 w-8 items-center justify-center border-[1.5px] border-line text-ink hover:border-ink disabled:pointer-events-none disabled:opacity-35";

  return (
    <div className="flex items-center justify-between gap-3 border-t-[1.5px] border-line bg-sand/25 px-3.5 py-2.5 sm:px-4">
      <span className="text-[10.5px] text-mute">
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <span className="hidden text-[10.5px] font-medium text-mute min-[380px]:inline">
          Page {page} of {pages}
        </span>
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={page <= 1 || paging}
            onClick={() => navigate(prevHref, { scroll: false })}
            aria-label="Previous page"
            className={buttonClass}
          >
            {pendingHref === prevHref ? (
              <SpinnerIcon size={ICON_SIZE.button} className="animate-spin" aria-hidden />
            ) : (
              <PrevPageIcon size={ICON_SIZE.button} aria-hidden />
            )}
          </button>
          <button
            type="button"
            disabled={page >= pages || paging}
            onClick={() => navigate(nextHref, { scroll: false })}
            aria-label="Next page"
            className={buttonClass}
          >
            {pendingHref === nextHref ? (
              <SpinnerIcon size={ICON_SIZE.button} className="animate-spin" aria-hidden />
            ) : (
              <NextPageIcon size={ICON_SIZE.button} aria-hidden />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function messageLabel(templateName: string | null): string {
  if (!templateName) return "WhatsApp message";
  return templateName
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function formatDate(date: string): string {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00.000Z`));
}

function formatTime(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(instant));
}
