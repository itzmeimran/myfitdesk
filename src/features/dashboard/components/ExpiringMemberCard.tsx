import type { CSSProperties } from "react";
import Link from "next/link";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { LiveDot } from "@/components/LiveDot";
import { WhatsAppIcon, CallIcon, RenewIcon } from "@/core/ui/icons";
import { relativeDayLabel } from "@/features/expiry-watch/message";
import { TONE } from "./tones";

export type ExpiringMember = {
  subscriptionId: string;
  memberId: string;
  name: string;
  plan: string;
  endsOn: string;
  daysLeft: number;
  phone: string | null;
  avatarUrl: string | null;
};

function waLink(phone: string, memberName: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  const text = `Hi ${memberName}, your membership is expiring soon — reply here to renew.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * One row of "Expiring this week". A member with a photo gets the round
 * avatar; one without gets the square initials badge, so the two read
 * differently at a glance. Tone follows urgency: red for today or tomorrow,
 * amber for later in the week.
 *
 * Renew is the one primary action; Remind (WhatsApp) and Call only appear when
 * the member has a number. On a phone the three actions wrap to two rows with
 * Renew full width, rather than squeezing three labels into 90px each.
 */
export function ExpiringMemberCard({
  member: m,
  branchSuffix,
  step = 0,
}: {
  member: ExpiringMember;
  branchSuffix: string;
  step?: number;
}) {
  const t = TONE[m.daysLeft <= 1 ? "alert" : "caution"];
  const profileHref = `/dashboard/members/${m.memberId}${branchSuffix}`;
  const ends = new Date(m.endsOn).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

  return (
    <div
      style={{ "--d": `${0.7 + step * 0.06}s` } as CSSProperties}
      className={`db-in flex flex-col gap-3.5 border p-3.5 transition-colors duration-200 md:p-4 ${t.border} ${t.bg} ${t.hoverBorder}`}
    >
      <div className="flex items-center gap-3">
        <Link href={profileHref} className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar url={m.avatarUrl} name={m.name} size={44} squareFallback />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[15px] font-bold transition-colors hover:text-accent">{m.name}</span>
            <span className="truncate text-[13px] text-mute">
              {m.plan} · ends {ends}
            </span>
          </span>
        </Link>
        <span
          className={`flex min-h-[30px] flex-shrink-0 items-center gap-2 border px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] ${t.border} ${t.text}`}
        >
          <LiveDot className={t.dot} />
          <span className="hidden sm:inline">{m.daysLeft === 0 ? "Expires today" : `Expires ${relativeDayLabel(m.daysLeft)}`}</span>
          <span className="sm:hidden">{m.daysLeft === 0 ? "Today" : m.daysLeft === 1 ? "Tomorrow" : `${m.daysLeft} days`}</span>
        </span>
      </div>
      <div className={`grid gap-2 ${m.phone ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-1"}`}>
        {m.phone ? (
          <>
            <Button
              variant="secondary"
              icon={WhatsAppIcon}
              href={waLink(m.phone, m.name)}
              target="_blank"
              rel="noopener noreferrer"
              fullWidth
            >
              Remind
            </Button>
            <Button variant="secondary" icon={CallIcon} href={`tel:${m.phone}`} fullWidth>
              Call
            </Button>
          </>
        ) : null}
        <Button
          variant="primary"
          icon={RenewIcon}
          href={profileHref}
          fullWidth
          className={m.phone ? "col-span-2 sm:col-span-1" : ""}
        >
          Renew
        </Button>
      </div>
    </div>
  );
}
