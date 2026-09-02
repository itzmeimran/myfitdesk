"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Sheet } from "@/components/Sheet";
import { formatMinor } from "@/core/money/format";
import { getNotificationsSummary, type NotificationsSummary } from "@/features/notifications/actions";

const EMPTY: NotificationsSummary = {
  branchName: null,
  expiring: [],
  expiringTotal: 0,
  pendingPayments: [],
  pendingTotal: 0,
};

function formatEndsOn(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/**
 * Header bell — upcoming expiries and payments still waiting on
 * confirmation, reachable from every dashboard screen (not just Overview,
 * which already shows the same "Expiring this week" list inline). A Client
 * Component because it needs the active `?branch=` scope and layouts don't
 * get `searchParams` in this Next.js version; it fetches its own data by
 * calling the getNotificationsSummary Server Action directly, the same
 * imperative-call pattern AddMemberWizard and SendTestEmailButton use.
 */
export function NotificationsBell() {
  const searchParams = useSearchParams();
  const branchId = searchParams.get("branch");
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<NotificationsSummary>(EMPTY);

  const refresh = useCallback(() => {
    void getNotificationsSummary(branchId).then(setSummary);
  }, [branchId]);

  // Load once per branch so the badge count is right without opening the
  // sheet, then refresh again on open in case something changed elsewhere
  // (a payment confirmed, a membership sold) since the last fetch.
  useEffect(() => {
    refresh();
  }, [refresh]);

  const total = summary.expiringTotal + summary.pendingTotal;
  const branchSuffix = branchId ? `?branch=${encodeURIComponent(branchId)}` : "";
  const hasNothing = summary.expiring.length === 0 && summary.pendingPayments.length === 0;

  return (
    <>
      <button
        type="button"
        aria-label={total > 0 ? `Notifications, ${total} update${total === 1 ? "" : "s"}` : "Notifications"}
        onClick={() => {
          setOpen(true);
          refresh();
        }}
        className="relative flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center border-[1.5px] border-ink text-ink"
      >
        <BellIcon />
        {total > 0 ? (
          <span className="absolute -right-1.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
            {total > 9 ? "9+" : total}
          </span>
        ) : null}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="Notifications"
        title={total > 0 ? `${total} update${total === 1 ? "" : "s"}` : "All caught up"}
      >
        <div className="flex flex-col gap-4">
          {summary.expiring.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2.5">
                <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                  Expiring soon
                </span>
                {summary.expiringTotal > summary.expiring.length ? (
                  <Link
                    href={`/dashboard/members${branchSuffix}`}
                    onClick={() => setOpen(false)}
                    className="text-[11px] font-bold text-accent"
                  >
                    All {summary.expiringTotal} →
                  </Link>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                {summary.expiring.map((m) => (
                  <Link
                    key={m.subscriptionId}
                    href={`/dashboard/members/${m.memberId}${branchSuffix}`}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 hover:border-ink"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] font-bold">{m.name}</span>
                      <span className="text-[10.5px] text-mute">
                        {m.plan} · ends {formatEndsOn(m.endsOn)}
                      </span>
                    </span>
                    <span className="flex-shrink-0 bg-accent/8 px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">
                      {m.daysLeft === 0 ? "today" : `${m.daysLeft}d`}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          {summary.pendingPayments.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2.5">
                <span className="text-[10px] font-bold uppercase tracking-[0.13em] text-mute">
                  Payments pending confirmation
                </span>
                {summary.pendingTotal > summary.pendingPayments.length ? (
                  <Link
                    href={`/dashboard/payments${branchSuffix}`}
                    onClick={() => setOpen(false)}
                    className="text-[11px] font-bold text-accent"
                  >
                    All {summary.pendingTotal} →
                  </Link>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                {summary.pendingPayments.map((p) => (
                  <Link
                    key={p.id}
                    href={`/dashboard/payments${branchSuffix}`}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2.5 border-[1.5px] border-line px-3 py-2.5 hover:border-ink"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] font-bold">{p.memberName}</span>
                      <span className="text-[10.5px] text-mute">
                        {p.method.replace("_", " ")} · {formatEndsOn(p.paidAt)}
                      </span>
                    </span>
                    <span className="flex-shrink-0 text-[13px] font-bold">
                      {formatMinor(p.amountMinor, p.currency)}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          {hasNothing ? (
            <p className="border-[1.5px] border-line px-4 py-8 text-center text-[12.5px] text-mute">
              No expiries or pending payments right now.
            </p>
          ) : null}
        </div>
      </Sheet>
    </>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}
