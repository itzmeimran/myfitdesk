import Link from "next/link";
import type { OverviewActivityItem } from "@/features/dashboard/activity";
import { NextIcon, NextPageIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { NOTIFICATION_ICONS, NOTIFICATION_ICON_FALLBACK } from "@/features/notifications/notification-icons";
import type { NotificationType } from "@/features/notifications/create-notification";
import { formatMinor } from "@/core/money/format";
import { methodLabel } from "@/features/payments/method-label";

/** Same relative formatting the Notifications page uses, so a row reads
 * identically in both places. */
function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Today's activity in this gym, on Overview.
 *
 * The `notifications` table (migration 0016, per-user read state in 0024)
 * has been fully built and live-refreshed since the P2 realtime pass, and
 * the only way into it was the header bell — so a member added or a payment
 * recorded by a colleague at the other end of the gym was invisible on the
 * screen everyone actually sits on.
 *
 * **Scoped to today only** (see `buildOverviewActivity`) — Overview is a
 * landing screen someone checks throughout the day, not a history browser;
 * anything older is one click away via "View all". This also means the
 * section can genuinely be empty on a quiet day, which is fine — see below.
 *
 * **Rows are clickable and go to the real record** — a member row opens that
 * member's profile, a payment row opens their receipt (via the same
 * `?openPayment=` deep link the Notifications page and the member-detail
 * page already understand — see `targets.ts`), a plan change opens the
 * member it belongs to, a new branch opens Branches. This used to be a flat
 * list of `<div>`s with no destination at all. A payment row also carries
 * the same detail a Transactions-screen row shows — member, amount, method,
 * a "Due" tag while unconfirmed — rather than just "Payment received /
 * ₹2,800.00" as plain text.
 *
 * Read state is shown but nothing is marked read here: opening Overview is
 * not the same as having read an item, and clearing a colleague-facing
 * badge as a side effect of landing on the home screen is precisely the bug
 * migration 0024 was written to fix. Marking read stays on
 * /dashboard/notifications, where it is a deliberate action.
 *
 * No empty state — an account with no activity yet (today, or ever) is
 * already looking at Overview's own "No members yet" prompt or a quiet
 * screen, and a second "nothing here" box under it would just be noise.
 */
export function RecentActivity({ items, href }: { items: OverviewActivityItem[]; href: string }) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2.5">
        <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Today&apos;s activity</h2>
        {/* Deliberately not "N unread": the header bell already owns that
            number, and a second copy computed from a five-row slice would
            either disagree with it or cost another round trip to agree. */}
        <Link href={href} className="flex items-center gap-1.5 text-[11px] font-bold text-accent">
          View all
          <NextIcon size={ICON_SIZE.button} aria-hidden />
        </Link>
      </div>
      <div className="flex flex-col border-[1.5px] border-line">
        {items.map((item) => (
          <ActivityRow key={item.id} item={item} />
        ))}
      </div>
    </div>
  );
}

function ActivityRow({ item }: { item: OverviewActivityItem }) {
  const rowBase = `flex w-full items-center gap-3 border-b border-line px-3 py-2.5 text-left transition-colors last:border-b-0 md:px-3.5 ${
    item.unread ? "bg-hi/10" : ""
  }`;
  const clickable = `${rowBase} ${item.href ? "hover:bg-sand/40" : ""}`;

  const content = item.payment ? <PaymentRowContent item={item} /> : <GenericRowContent item={item} />;

  if (item.href) {
    return (
      <Link href={item.href} className={clickable}>
        {content}
      </Link>
    );
  }
  // No known destination (a deleted/unresolvable record, or a type with no
  // natural target) — still a real row, just not a link.
  return <div className={rowBase}>{content}</div>;
}

function PaymentRowContent({ item }: { item: OverviewActivityItem }) {
  const p = item.payment!;
  const isPending = p.status === "pending_confirmation";
  const isRefunded = p.status === "refunded";

  return (
    <>
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center bg-sand text-[10.5px] font-bold text-mute">
        {initialsOf(p.memberName)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] font-bold tracking-[-0.005em]">{p.memberName}</span>
        <span className="truncate text-[10.5px] text-mute">
          {item.title} · {methodLabel(p.method)} · {timeAgo(item.createdAt)}
        </span>
      </span>
      <span className="flex flex-shrink-0 flex-col items-end gap-0.5">
        <span className={`text-[13px] font-bold tabular-nums ${isPending ? "text-accent" : ""}`}>
          {formatMinor(p.amountMinor, p.currency)}
        </span>
        {isPending ? (
          <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-accent">Due</span>
        ) : isRefunded ? (
          <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-mute">Refunded</span>
        ) : null}
      </span>
      {item.href ? (
        <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
      ) : null}
    </>
  );
}

function GenericRowContent({ item }: { item: OverviewActivityItem }) {
  const Icon = NOTIFICATION_ICONS[item.type as NotificationType] ?? NOTIFICATION_ICON_FALLBACK;

  return (
    <>
      <span
        className={`flex h-9 w-9 flex-shrink-0 items-center justify-center ${
          item.unread ? "bg-accent/10 text-accent" : "bg-sand text-mute"
        }`}
      >
        <Icon size={ICON_SIZE.nav} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[12.5px] font-bold">{item.title}</span>
        {item.subtitle ? <span className="truncate text-[10.5px] text-mute">{item.subtitle}</span> : null}
        {item.secondaryLabel ? (
          <span className="truncate text-[10px] text-mute2">+ {item.secondaryLabel}</span>
        ) : null}
      </span>
      <span className="flex flex-shrink-0 flex-col items-end gap-1">
        <span className="text-[10px] text-mute">{timeAgo(item.createdAt)}</span>
        {item.unread ? <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" aria-hidden /> : null}
      </span>
      {item.href ? (
        <NextPageIcon size={ICON_SIZE.button} className="flex-shrink-0 text-mute3" aria-hidden />
      ) : null}
    </>
  );
}
