/**
 * Whether a gym may still operate, derived from its subscription dates.
 *
 * Pure and dependency-free on purpose: this decides whether a gym can take
 * a payment at the desk, so it must be trivially readable and testable, and
 * it must give the same answer everywhere it is asked.
 *
 * Access is computed from `current_period_end` + `grace_days`, never read
 * off the stored `status` column. `status` says what the owner intends
 * (trial? cancelled?); the dates say what is true today. A stored
 * "is_active" flag would need something to keep it true as time passes,
 * and the thing that eventually fails to run is exactly how a paying gym
 * ends up locked out at 6am.
 */

export type BillingAccessState =
  /** Inside a free trial. Full access. */
  | "trialing"
  /** Paid and inside the paid period. Full access. */
  | "active"
  /** Past the period end but inside the grace window — still full access,
   * with a warning, because an owner mid-shift must never be stopped. */
  | "grace"
  /** Past grace. The dashboard still shows everything; nothing can be
   * created or changed until the package is renewed. */
  | "read_only";

export type BillingAccess = {
  state: BillingAccessState;
  /** The single flag every mutation checks. */
  canWrite: boolean;
  /**
   * The owner's stated intent, straight off the row — null when there is
   * no subscription row at all.
   *
   * `state` says what is true today; this says what happens next, and only
   * this can tell the two apart in the one case where they disagree: a
   * **cancelled** package inside its paid period resolves to `state:
   * "active"` (it is, and must stay, fully usable) but it will not renew.
   * Announcing "Renews 24 Sep" there would be a plain lie, so anything
   * that words a renewal has to read this too.
   */
  status: SubscriptionRow["status"] | null;
  periodEnd: Date | null;
  /** When read-only actually begins: periodEnd + grace_days. */
  readOnlyFrom: Date | null;
  /** Whole days until the period ends. Negative once it has passed. */
  daysUntilExpiry: number | null;
  /** Whole days until write access is lost. Negative once it has been. */
  daysUntilReadOnly: number | null;
  /** The active package's caps — null means unlimited. A gym with no
   * package yet (trialing, or a grandfathered org) also gets null/null/null:
   * caps only bite once a package is actually chosen, never during a
   * trial. See features/billing/limits.ts for where these are enforced. */
  limits: PlanLimits;
  /** A plan has already been bought and is waiting to start when this period
   * ends (organization_subscriptions.pending_package_id). Renewal is therefore
   * taken care of: the "renew now" nudges stay quiet while it is true. */
  hasUpcomingPlan: boolean;
};

export type PlanLimits = {
  maxBranches: number | null;
  maxMembers: number | null;
  maxStaff: number | null;
};

const UNLIMITED: PlanLimits = { maxBranches: null, maxMembers: null, maxStaff: null };

export type SubscriptionRow = {
  status: "trialing" | "active" | "cancelled";
  current_period_end: string;
  grace_days: number;
  /** The joined package's caps, or null when on no package (trial /
   * grandfathered). Raw column names, matching the PostgREST embed shape
   * so callers can pass the query result straight through. */
  package_limits?: { max_branches: number | null; max_members: number | null; max_staff: number | null } | null;
  /** Set while a purchased plan is scheduled to start after the current period. */
  pending_package_id?: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from `now` to `target`, rounded up, so "expires in a few
 * hours" reads as 1 day left rather than 0. */
function daysBetween(now: Date, target: Date): number {
  return Math.ceil((target.getTime() - now.getTime()) / DAY_MS);
}

/**
 * `subscription` is null when the organization has no row — which should
 * not happen (migration 0028 backfills every org and a trigger covers new
 * ones), but if it ever does, this **degrades open**: full access.
 *
 * That direction is deliberate. Degrading closed would turn a missing row,
 * an unapplied migration, or a transient read failure into every gym in the
 * product being unable to work, which is far worse than a gym getting free
 * access until someone notices.
 */
export function resolveBillingAccess(
  subscription: SubscriptionRow | null,
  now: Date = new Date(),
): BillingAccess {
  if (!subscription) {
    return {
      state: "active",
      canWrite: true,
      status: null,
      periodEnd: null,
      readOnlyFrom: null,
      daysUntilExpiry: null,
      daysUntilReadOnly: null,
      limits: UNLIMITED,
      hasUpcomingPlan: false,
    };
  }

  const limits: PlanLimits = subscription.package_limits
    ? {
        maxBranches: subscription.package_limits.max_branches,
        maxMembers: subscription.package_limits.max_members,
        maxStaff: subscription.package_limits.max_staff,
      }
    : UNLIMITED;

  const periodEnd = new Date(subscription.current_period_end);
  if (Number.isNaN(periodEnd.getTime())) {
    return {
      state: "active",
      canWrite: true,
      status: subscription.status,
      periodEnd: null,
      readOnlyFrom: null,
      daysUntilExpiry: null,
      daysUntilReadOnly: null,
      limits,
      hasUpcomingPlan: Boolean(subscription.pending_package_id),
    };
  }

  const readOnlyFrom = new Date(periodEnd.getTime() + subscription.grace_days * DAY_MS);
  const daysUntilExpiry = daysBetween(now, periodEnd);
  const daysUntilReadOnly = daysBetween(now, readOnlyFrom);

  let state: BillingAccessState;
  if (now < periodEnd) {
    state = subscription.status === "trialing" ? "trialing" : "active";
  } else if (now < readOnlyFrom) {
    state = "grace";
  } else {
    state = "read_only";
  }

  return {
    state,
    canWrite: state !== "read_only",
    status: subscription.status,
    periodEnd,
    readOnlyFrom,
    daysUntilExpiry,
    daysUntilReadOnly,
    limits,
    hasUpcomingPlan: Boolean(subscription.pending_package_id),
  };
}

/** How loud a piece of billing UI should be. Maps to the same three
 * treatments the dashboard already uses elsewhere: quiet sand, an accent
 * outline, and a filled accent block. */
export type BillingTone = "neutral" | "warn" | "stop";

/** Inside this many days of the period ending, the owner is told about it.
 * Renewal here is manual — nothing auto-debits (see CLAUDE.md, "Auto-debit
 * is not built") — so an approaching end date is genuinely something the
 * owner has to act on, not an FYI. */
const NOTICE_WINDOW_DAYS = 7;

/** Inside this many days, the *trial* pill goes from a quiet amber warning to
 * the same filled/urgent treatment expiry itself gets — the "0–2 days left"
 * tier a gym owner genuinely needs to act on today, not just notice. */
const TRIAL_CRITICAL_DAYS = 2;

function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/**
 * A period end as the gym would write it — "24 Sep", or "24 Sep 2027" once
 * it is no longer this year, since a bare day/month is ambiguous on a
 * yearly package.
 *
 * `timeZone` is not optional on purpose. `current_period_end` is a
 * `timestamptz`, so formatting it in the server's zone (UTC on Vercel) puts
 * an IST gym on the wrong date for the last 5½ hours of every day — the
 * same class of bug P0.1 fixed across the rest of this app.
 */
export function formatBillingDate(date: Date, timeZone: string): string {
  const year = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric" }).format(d);
  const sameYear = year(date) === year(new Date());

  // Assembled from parts rather than taken as a formatted string, for one
  // reason: ICU's en-GB abbreviated months are three letters except
  // September, which it renders "Sept". That single odd token is wide
  // enough to matter in a compact header pill, and it makes the app
  // inconsistent with itself for one month a year. Truncating the month
  // part to three characters is correct for every English abbreviation,
  // not a special case for September.
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).formatToParts(date);

  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  const day = value("day");
  const month = value("month").slice(0, 3);
  return sameYear ? `${day} ${month}` : `${day} ${month} ${value("year")}`;
}

export type BillingStatusPill = {
  tone: BillingTone;
  /** The state itself: "Trial" / "Active" / "Cancelled" / "Expired". */
  label: string;
  /** The validity half — "5 days left", "Renews 24 Sep", "Renew now".
   * Null when there is genuinely nothing to say (no renewal date on file). */
  detail: string | null;
  /** What survives on a narrow header, where the full pill would push the
   * branch name out. Never longer than "Trial · 5d". */
  short: string;
  /** The whole thing as a sentence, for the pill's tooltip — so the
   * information the short form drops is still one hover/long-press away. */
  title: string;
};

/**
 * The header pill's copy and tone, derived from the same `BillingAccess`
 * every mutation is gated on. Presentation only: it decides nothing, it
 * just words what `resolveBillingAccess` already worked out.
 *
 * Kept here beside `billingNotice` so the pill and the banner cannot drift
 * into describing the same subscription two different ways.
 */
export function billingStatusPill(access: BillingAccess, timeZone: string): BillingStatusPill {
  const end = access.periodEnd ? formatBillingDate(access.periodEnd, timeZone) : null;

  // Expired, whether or not the grace window still permits writes. The
  // period is over either way, and "you have 2 days before the dashboard
  // locks" is the banner's job to explain — the pill says the actionable
  // half. Filled accent: this is the one state the owner must not miss.
  if (access.state === "read_only" || access.state === "grace") {
    return {
      tone: "stop",
      label: "Expired",
      detail: "Renew now",
      short: "Expired",
      title: end
        ? `Your MyFitDesk subscription expired on ${end}. Renew to continue.`
        : "Your MyFitDesk subscription has expired. Renew to continue.",
    };
  }

  if (access.state === "trialing") {
    const d = access.daysUntilExpiry ?? 0;
    const endsToday = d <= 0;
    // Three progressive tiers, not just on/off: healthy (>7 days, quiet
    // sand — same as "Active"), warning (3–7 days, amber outline), urgent
    // (0–2 days, the same filled/stop treatment an actual expiry gets) — so
    // the pill's own colour already tells the owner how much time is left,
    // not just that a trial exists.
    // A plan that is already bought and queued means nothing is left to do
    // about the trial ending, so the pill stays quiet.
    const tone: BillingTone = access.hasUpcomingPlan
      ? "neutral"
      : endsToday || d <= TRIAL_CRITICAL_DAYS
        ? "stop"
        : d <= NOTICE_WINDOW_DAYS
          ? "warn"
          : "neutral";
    return {
      tone,
      label: "Trial",
      detail: endsToday ? "Ends today" : `${plural(d, "day")} left`,
      short: endsToday ? "Trial · today" : `Trial · ${d}d`,
      title: access.hasUpcomingPlan
        ? `Your MyFitDesk free trial ends ${endsToday ? "today" : `in ${plural(d, "day")}${end ? ` on ${end}` : ""}`}. Your next plan is already scheduled to start after it.`
        : endsToday
          ? "Your MyFitDesk free trial ends today. Choose a package to keep full access."
          : `Your MyFitDesk free trial ends in ${plural(d, "day")}${end ? ` on ${end}` : ""}.`,
    };
  }

  // Cancelled, but paid up to the end of the billing period. Still fully
  // active — it simply will not renew, so it must never say "Renews".
  if (access.status === "cancelled") {
    return {
      tone: access.hasUpcomingPlan ? "neutral" : "warn",
      label: "Cancelled",
      detail: end ? `Ends ${end}` : "Ending",
      short: "Cancelled",
      title: end
        ? `Your MyFitDesk subscription is cancelled and stays active until ${end}. It will not renew.`
        : "Your MyFitDesk subscription is cancelled and will not renew.",
    };
  }

  // Paid and healthy. No renewal date on file (a missing subscription row,
  // or an unparseable date — both degrade open) means the honest thing to
  // show is the state alone, not a fabricated date.
  if (!end) {
    return {
      tone: "neutral",
      label: "Active",
      detail: null,
      short: "Active",
      title: "Your MyFitDesk subscription is active.",
    };
  }

  const d = access.daysUntilExpiry;
  // With the next plan already bought there is nothing to renew: the date is
  // when the next plan takes over, not a deadline.
  const needsRenewal = d !== null && d <= NOTICE_WINDOW_DAYS && !access.hasUpcomingPlan;
  return {
    tone: needsRenewal ? "warn" : "neutral",
    label: "Active",
    detail: access.hasUpcomingPlan ? `Next plan ${end}` : `Renews ${end}`,
    short: "Active",
    title: needsRenewal
      ? `Your MyFitDesk subscription needs renewing in ${plural(d, "day")}, on ${end}.`
      : access.hasUpcomingPlan
        ? `Your MyFitDesk subscription is active until ${end}. Your next plan is already scheduled to start then.`
        : `Your MyFitDesk subscription is active until ${end}.`,
  };
}

export type BillingNotice = {
  tone: BillingTone;
  title: string;
  message: string;
  /** What the button says. The banner only renders it for an owner —
   * staff and trainers can't buy a package. */
  ctaLabel: string;
};

/**
 * Copy for the dashboard banner. Returns null when there is nothing worth
 * saying — a gym comfortably inside its period is **not** nagged, and an
 * account in good standing gets no banner at all; the header pill carries
 * that quietly instead.
 */
export function billingNotice(access: BillingAccess, timeZone: string): BillingNotice | null {
  const end = access.periodEnd ? formatBillingDate(access.periodEnd, timeZone) : null;

  if (access.state === "read_only") {
    return {
      tone: "stop",
      title: "Your subscription has expired",
      message: `Renew your subscription to continue managing your gym.${end ? ` It expired on ${end}.` : ""} You can still see everything — adding members, taking payments and other changes are paused until you renew. Nothing has been deleted.`,
      ctaLabel: "Renew subscription",
    };
  }

  if (access.state === "grace") {
    const d = access.daysUntilReadOnly ?? 0;
    return {
      tone: "stop",
      title: "Your subscription has expired",
      message: `Renew your subscription to continue managing your gym. You have ${plural(d, "day")} of full access left before the dashboard becomes read-only.`,
      ctaLabel: "Renew subscription",
    };
  }

  const d = access.daysUntilExpiry;
  if (d === null || d > NOTICE_WINDOW_DAYS) return null;
  // The next plan is already bought and waiting, so there is nothing left for
  // the owner to renew. (Expired accounts above still get their notice.)
  if (access.hasUpcomingPlan) return null;

  if (access.state === "trialing") {
    return {
      tone: "warn",
      title: d <= 0 ? "Your trial ends today" : `Your trial ends in ${plural(d, "day")}`,
      message: "Upgrade your plan to continue using MyFitDesk without interruption.",
      ctaLabel: "View plans",
    };
  }

  // Cancelled and running out: it will not renew itself, so this is the
  // last window in which the owner can keep the account without a gap.
  if (access.status === "cancelled") {
    return {
      tone: "warn",
      title: d <= 0 ? "Your subscription ends today" : `Your subscription ends in ${plural(d, "day")}`,
      message: `Your plan is cancelled and won't renew${end ? ` after ${end}` : ""}. Renew to keep managing your gym without interruption.`,
      ctaLabel: "Renew subscription",
    };
  }

  // Paid, still active, but close to the end. Renewal is manual here, so
  // this is a genuine to-do rather than a courtesy heads-up.
  return {
    tone: "warn",
    title: d <= 0 ? "Your subscription ends today" : `Your subscription renews in ${plural(d, "day")}`,
    message: `Renew${end ? ` by ${end}` : ""} to continue using MyFitDesk without interruption.`,
    ctaLabel: "Renew subscription",
  };
}
