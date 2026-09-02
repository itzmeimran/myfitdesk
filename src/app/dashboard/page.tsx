import Link from "next/link";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import {
  getOverviewStats,
  getRevenueSummary,
  getBranchStrip,
  getExpiringSoon,
  getLapsedSummary,
} from "@/features/dashboard/queries";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { formatMinor } from "@/core/money/format";

function waLink(phone: string, memberName: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  const text = `Hi ${memberName}, your membership is expiring soon — reply here to renew.`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

// No "name" field exists on staff_memberships (only email) — derive a
// display name from the email's local part rather than fabricate one.
function displayNameFromEmail(email: string | null): string {
  if (!email) return "there";
  return email
    .split("@")[0]
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function greetingForHour(timezone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: timezone }).format(
      new Date(),
    ),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  const supabase = await createClient();
  const branchId = ctx.currentBranch?.id ?? null;

  const [stats, revenue, branchStrip, expiringSoon, lapsed] = await Promise.all([
    getOverviewStats(supabase, ctx.organization.id, branchId),
    getRevenueSummary(supabase, ctx.organization.id, branchId),
    getBranchStrip(supabase, ctx.organization.id, ctx.branches),
    getExpiringSoon(supabase, ctx.organization.id, branchId),
    getLapsedSummary(supabase, ctx.organization.id, branchId),
  ]);

  if (!ctx.currentBranch) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
        <span className="font-display text-lg">No branch yet</span>
        <p className="max-w-sm text-[13px] leading-relaxed text-mute">
          This organization doesn&apos;t have a branch set up. Run the seed script or add one from
          Settings once that screen exists.
        </p>
      </div>
    );
  }

  const branchSuffix = `?branch=${ctx.currentBranch.id}`;
  const timezone = ctx.currentBranch.timezone;
  const greeting = `${greetingForHour(timezone)}, ${displayNameFromEmail(ctx.email)}.`;
  const today = new Date().toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: timezone,
  });
  const tiles = [
    { label: "Active memberships", value: stats.activeMembers },
    { label: "Total members", value: stats.totalMembers },
    { label: "Expiring in 7 days", value: stats.expiringIn7Days, tone: "text-accent" },
    { label: "Expired", value: stats.expiredCount, tone: "text-accent" },
  ];
  const collectedTotal = revenue.collectedMinor + revenue.pendingMinor;
  const collectedShare = collectedTotal > 0 ? Math.round((revenue.collectedMinor / collectedTotal) * 100) : 0;

  return (
    <div className="flex flex-col gap-6 px-4 py-5">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-2xl tracking-[-0.025em]">{greeting}</h1>
        <p className="text-xs text-mute">{today}</p>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {tiles.map((t) => (
          <div key={t.label} className="flex min-h-[100px] flex-col gap-1.5 border-[1.5px] border-line p-3.5">
            <span className="text-[9px] font-bold uppercase tracking-[0.13em] leading-snug text-mute">
              {t.label}
            </span>
            <span className={`font-display text-[27px] leading-none tracking-[-0.02em] ${t.tone ?? ""}`}>
              {t.value}
            </span>
          </div>
        ))}
      </div>

      {stats.totalMembers === 0 ? (
        <div className="flex flex-col items-center gap-3 border-[1.5px] border-line px-6 py-14 text-center">
          <span className="font-display text-lg">No members yet</span>
          <p className="max-w-xs text-[13px] leading-relaxed text-mute">
            Add your first member to start tracking memberships, payments and renewals.
          </p>
          <Link
            href={`/dashboard/members${branchSuffix}`}
            className="mt-1 border-[1.5px] border-ink bg-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-hi transition hover:bg-hi hover:text-ink active:scale-[0.98]"
          >
            Add a member
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2.5 bg-ink p-4 text-paper">
            <div className="flex items-baseline justify-between gap-2.5">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-hi">
                Collected this month
              </span>
            </div>
            <span className="font-display text-[29px] tracking-[-0.02em]">
              {formatMinor(revenue.collectedMinor, revenue.currency)}
            </span>
            <div className="flex h-1.5 bg-inkline">
              <span className="bg-hi" style={{ width: `${collectedShare}%` }} />
            </div>
            <div className="flex items-center justify-between gap-2.5">
              <span className="text-[10.5px] text-mute3">
                {revenue.pendingMinor > 0
                  ? `${formatMinor(revenue.pendingMinor, revenue.currency)} pending · ${revenue.pendingCount} payment${revenue.pendingCount === 1 ? "" : "s"}`
                  : "Nothing pending confirmation"}
              </span>
              <Link
                href={`/dashboard/payments${branchSuffix}`}
                className="text-[11px] font-bold text-hi"
              >
                Chase dues →
              </Link>
            </div>
          </div>

          {ctx.branches.length > 1 ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Across branches</h2>
                <Link href="/dashboard/branches" className="text-[11px] font-bold text-accent">
                  Compare →
                </Link>
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-0.5">
                {branchStrip.map((b) => {
                  const active = b.id === ctx.currentBranch?.id;
                  return (
                    <Link
                      key={b.id}
                      href={`/dashboard?branch=${b.id}`}
                      className={`flex w-[146px] flex-shrink-0 flex-col gap-1.5 border-[1.5px] p-3 text-left ${
                        active ? "border-ink bg-ink text-paper" : "border-line bg-transparent text-ink"
                      }`}
                    >
                      <span className="truncate text-[11.5px] font-bold">{b.name}</span>
                      <span className="font-display text-[19px] tracking-[-0.02em]">{b.active}</span>
                      <span className={`text-[10px] ${active ? "text-mute3" : "text-mute"}`}>
                        active · {b.expiring} expiring
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : null}

          {expiringSoon.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Expiring this week</h2>
                <Link href={`/dashboard/members${branchSuffix}`} className="text-[11px] font-bold text-accent">
                  All {stats.expiringIn7Days} →
                </Link>
              </div>
              {expiringSoon.map((m) => (
                <div key={m.subscriptionId} className="flex flex-col gap-2.5 border border-line p-3">
                  <div className="flex items-center gap-2.5">
                    <Link
                      href={`/dashboard/members/${m.memberId}${branchSuffix}`}
                      className="flex min-w-0 flex-1 items-center gap-2.5"
                    >
                      <span className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center bg-sand text-[11px] font-bold">
                        {m.name
                          .split(" ")
                          .map((w) => w[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase()}
                      </span>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[13px] font-bold">{m.name}</span>
                        <span className="text-[10.5px] text-mute">
                          {m.plan} · ends{" "}
                          {new Date(m.endsOn).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                        </span>
                      </span>
                    </Link>
                    <span className="flex-shrink-0 bg-accent/8 px-1.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.1em] text-accent">
                      {m.daysLeft === 0 ? "today" : `${m.daysLeft}d`}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    {m.phone ? (
                      <a
                        href={waLink(m.phone, m.name)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 border-[1.5px] border-ink py-2 text-center text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
                      >
                        Remind
                      </a>
                    ) : null}
                    {m.phone ? (
                      <a
                        href={`tel:${m.phone}`}
                        className="flex-1 border-[1.5px] border-ink py-2 text-center text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
                      >
                        Call
                      </a>
                    ) : null}
                    <Link
                      href={`/dashboard/members/${m.memberId}${branchSuffix}`}
                      className="flex-1 bg-hi py-2 text-center text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
                    >
                      Renew
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {lapsed.total > 0 ? (
            <div className="flex flex-col gap-3 border-[1.5px] border-line p-4">
              <h2 className="text-[10px] font-bold uppercase tracking-[0.14em]">Lapsed memberships</h2>
              <div className="flex items-end gap-3">
                <span className="font-display text-[33px] leading-[0.9] tracking-[-0.02em]">
                  {lapsed.total}
                </span>
                <span className="pb-0.5 text-[11.5px] leading-tight text-mute">
                  expired without renewing. {lapsed.last30Days} lapsed in the last 30 days.
                </span>
              </div>
              <Link
                href={`/dashboard/members${branchSuffix}`}
                className="border-[1.5px] border-ink py-2.5 text-center text-[11.5px] font-bold text-ink hover:bg-ink hover:text-paper"
              >
                Review list
              </Link>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
