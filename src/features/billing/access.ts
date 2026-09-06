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
      periodEnd: null,
      readOnlyFrom: null,
      daysUntilExpiry: null,
      daysUntilReadOnly: null,
      limits: UNLIMITED,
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
      periodEnd: null,
      readOnlyFrom: null,
      daysUntilExpiry: null,
      daysUntilReadOnly: null,
      limits,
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
    periodEnd,
    readOnlyFrom,
    daysUntilExpiry,
    daysUntilReadOnly,
    limits,
  };
}

/** Copy for the banner. Returns null when there is nothing worth saying —
 * a gym comfortably inside its period should not be nagged. */
export function billingNotice(access: BillingAccess): { tone: "info" | "warn" | "stop"; message: string } | null {
  if (access.state === "read_only") {
    return {
      tone: "stop",
      message: "Your package has expired. You can still see everything, but adding members, taking payments and other changes are paused until you renew.",
    };
  }
  if (access.state === "grace") {
    const d = access.daysUntilReadOnly ?? 0;
    return {
      tone: "warn",
      message: `Your package expired. You have ${d} ${d === 1 ? "day" : "days"} of full access left before the dashboard becomes read-only.`,
    };
  }
  const left = access.daysUntilExpiry;
  if (left !== null && left <= 7) {
    return {
      tone: access.state === "trialing" ? "warn" : "info",
      message:
        access.state === "trialing"
          ? `Your trial ends in ${left} ${left === 1 ? "day" : "days"}. Choose a package to keep full access.`
          : `Your package renews in ${left} ${left === 1 ? "day" : "days"}.`,
    };
  }
  return null;
}
