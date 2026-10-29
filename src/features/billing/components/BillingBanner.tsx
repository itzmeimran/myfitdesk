import Link from "next/link";
import { billingNotice, type BillingAccess } from "@/features/billing/access";

/**
 * The one place a lapsing package is announced, on every dashboard screen.
 *
 * Shown **only when the owner has something to do** — a trial running out,
 * a period ending, an expired account. A healthy paid subscription gets no
 * banner at all; the header's SubscriptionStatusPill carries that quietly
 * instead, so the dashboard stays uncluttered for the gyms that are fine.
 *
 * A plain Server Component — it needs no interactivity, and rendering it in
 * the layout means an owner cannot miss it by never visiting Subscription.
 *
 * Staff and trainers see the same warning but no renew button. They can't
 * buy a package (billing is owner-only), and a dead-end button would only
 * send them somewhere that refuses them — but they still need to know why
 * the dashboard has stopped accepting changes.
 */
export function BillingBanner({
  access,
  role,
  timeZone,
}: {
  access: BillingAccess;
  role: string;
  /** The gym's own timezone — see SubscriptionStatusPill for why dates
   * must not be formatted in the server's. */
  timeZone: string;
}) {
  const notice = billingNotice(access, timeZone);
  if (!notice) return null;

  const tone =
    notice.tone === "stop"
      ? "border-accent bg-accent/10"
      : notice.tone === "warn"
        ? "border-accent bg-accent/8"
        : "border-line bg-sand";
  const heading = notice.tone === "stop" || notice.tone === "warn" ? "text-accent" : "text-ink";
  const button =
    notice.tone === "stop"
      ? "border-accent bg-accent text-paper hover:brightness-110"
      : "border-ink bg-paper text-ink hover:bg-sand";

  return (
    <div
      className={`flex flex-col gap-2.5 border-b-[1.5px] px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4 md:px-8 ${tone}`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className={`text-[13px] font-bold tracking-[-0.01em] ${heading}`}>{notice.title}</p>
        <p className="text-[12px] text-mute">{notice.message}</p>
      </div>
      {role === "owner" ? (
        <Link
          href="/dashboard/billing"
          prefetch={false}
          className={`flex h-9 flex-shrink-0 items-center justify-center border-[1.5px] px-3.5 text-[12px] font-bold outline-offset-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink ${button}`}
        >
          {notice.ctaLabel}
        </Link>
      ) : null}
    </div>
  );
}
