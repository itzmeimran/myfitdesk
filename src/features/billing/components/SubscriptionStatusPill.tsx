import Link from "next/link";
import { LiveDot } from "@/components/LiveDot";
import { billingStatusPill, type BillingAccess } from "@/features/billing/access";

/**
 * The MyFitDesk account's own subscription state, in the dashboard header
 * beside the notifications bell. Shown at every width: a healthy paid
 * account reads as a green "Active" with a live ring (collapsing to just that
 * word on a phone), while renewal warnings, trials and expired accounts keep
 * their own tones.
 *
 * This is the **account** subscription (the gym paying MyFitDesk), not a
 * gym member's membership. The Overview tiles — Active Memberships, Total
 * Members, Expiring in 7 Days, Expired — are the other thing entirely and
 * are deliberately untouched by this.
 *
 * A plain Server Component reading `ctx.billing`, which every dashboard
 * render already resolves: no query, no round trip, and no second copy of
 * the expiry rules. All wording and tone come from `billingStatusPill`, so
 * this file only decides how it looks.
 *
 * Owner-only, matching `/dashboard/billing` itself (owner-only by RLS and
 * by the page's own check) and the Subscription nav item. Sending staff to
 * a screen that refuses them would be a dead end — they still learn why
 * the dashboard has stopped accepting changes from BillingBanner, which
 * everyone sees.
 */
export function SubscriptionStatusPill({
  access,
  timeZone,
}: {
  access: BillingAccess;
  /** The gym's own timezone (`organizations.default_timezone`) — a
   * `timestamptz` formatted in the server's zone puts an IST gym a day out
   * for the last 5½ hours of every day. */
  timeZone: string;
}) {
  const pill = billingStatusPill(access, timeZone);

  // A healthy paid account is the one state that gets the green treatment
  // and a live ring; a trial that is not close to ending stays the quiet
  // sand pill, since "trialing" is not the same promise as "paid up".
  const healthy = pill.tone === "neutral" && pill.label === "Active";

  const tone =
    pill.tone === "stop"
      ? "border-accent bg-accent text-paper hover:brightness-110"
      : pill.tone === "warn"
        ? "border-accent bg-accent/8 text-accent hover:bg-accent/15"
        : healthy
          ? "border-ok-line bg-ok-bg text-ink hover:border-ok"
          : "border-line bg-sand text-ink hover:border-ink";

  return (
    <Link
      href="/dashboard/billing"
      // No automatic prefetch: this link is on every dashboard page, and each prefetch renders the
      // whole dashboard layout. After any server action the cache goes stale and they all re-fetch.
      prefetch={false}
      // The whole pill is the target, not just its text: it is a block-level
      // flex row, so padding and the gap between halves are clickable too.
      className={`flex h-[34px] flex-shrink-0 items-center gap-2 whitespace-nowrap border-[1.5px] px-2.5 text-[11px] font-bold leading-none outline-offset-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${tone}`}
      // The detail half is dropped on a narrow header (below `sm`), so the
      // full sentence stays reachable on hover and long-press.
      title={pill.title}
      aria-label={pill.title}
    >
      {/* Below `sm` the pill collapses to its short form so it can never
          push the branch name out of the header. `hidden`/`inline` rather
          than truncation: a clipped date is worse than an absent one. */}
      {healthy ? (
        <LiveDot className="bg-ok" size={8} ring />
      ) : pill.tone !== "neutral" ? (
        <LiveDot className={pill.tone === "stop" ? "bg-paper" : "bg-accent"} size={7} />
      ) : null}
      <span className={`sm:hidden ${healthy ? "text-ok" : ""}`}>{pill.short}</span>
      <span className={`hidden sm:inline ${healthy ? "text-ok" : ""}`}>{pill.label}</span>
      {pill.detail ? (
        <>
          <span className="hidden opacity-40 sm:inline" aria-hidden>
            ·
          </span>
          <span className="hidden font-medium sm:inline">{pill.detail}</span>
        </>
      ) : null}
    </Link>
  );
}
