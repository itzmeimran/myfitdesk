import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import type { SessionContext } from "@/core/auth/get-session-context";
import { countResource } from "@/features/billing/limits";
import { formatBillingDate, type BillingAccess } from "@/features/billing/access";

/**
 * Status tiers for a usage/validity indicator — LOW (healthy) / MEDIUM
 * (approaching) / HIGH (at or past a threshold that needs attention) /
 * OVER (past a hard cap) / EXPIRED (validity only). Maps onto the same
 * three visual treatments `BillingTone` already uses elsewhere in this
 * feature (quiet sand / accent outline / filled accent), so a new colour
 * was never introduced — see `usageTone` below.
 */
export type UsageLevel = "low" | "medium" | "high" | "over";

export type ResourceUsage = {
  used: number;
  /** null = unlimited (no package yet, or a package with no cap on this
   * resource) — the exact same "null means unlimited" convention
   * `PlanLimits` already uses (see features/billing/access.ts). */
  limit: number | null;
  /** 0–100+, null when unlimited (nothing to divide by). */
  percent: number | null;
  level: UsageLevel | "unlimited";
};

export type ValidityLevel = "low" | "medium" | "high" | "expired";

export type ValidityUsage = {
  level: ValidityLevel;
  /** "Trial" or "Subscription" — which validity this is, per the spec's own
   * examples ("Trial / 5 days remaining" vs "Subscription / 24 days
   * remaining"). */
  kind: "trial" | "subscription";
  /** The exact line to show under the label: "24 days remaining",
   * "Expired", "Active until 24 Sep", etc. Built here so the panel and the
   * compact widget can never phrase the same state two different ways. */
  detail: string;
  remainingDays: number | null;
};

export type PlanUsage = {
  members: ResourceUsage;
  staff: ResourceUsage;
  validity: ValidityUsage;
};

/** Percentage thresholds for a capped resource (members/staff). Not
 * arbitrary — 70/90 is the same "approaching, then urgent" shape the
 * validity thresholds below use, just expressed as usage-remaining instead
 * of days-remaining. */
function usageLevel(used: number, limit: number): UsageLevel {
  if (used > limit) return "over";
  const percent = (used / limit) * 100;
  if (percent >= 90) return "high";
  if (percent >= 70) return "medium";
  return "low";
}

function resourceUsage(used: number, limit: number | null): ResourceUsage {
  if (limit === null) {
    return { used, limit: null, percent: null, level: "unlimited" };
  }
  const percent = limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0;
  return { used, limit, percent, level: usageLevel(used, limit) };
}

function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/**
 * Validity status derived from the exact same `BillingAccess` every write
 * guard and the header pill already read — never a second copy of the
 * expiry math. Thresholds (>30 low, 8–30 medium, 0–7 high, past the period
 * end = expired) apply identically whether the gym is trialing or paid,
 * since `daysUntilExpiry` already means "days until *this* period ends"
 * either way (see resolveBillingAccess).
 */
export function validityUsage(access: BillingAccess, timeZone: string): ValidityUsage {
  const kind: "trial" | "subscription" = access.state === "trialing" ? "trial" : "subscription";
  const days = access.daysUntilExpiry;

  // No subscription row, or an unparseable date — both degrade open (see
  // resolveBillingAccess). Nothing false to say about remaining days.
  if (days === null) {
    return { level: "low", kind, detail: "Active", remainingDays: null };
  }

  // Past the period end, whichever of grace/read_only that leaves write
  // access in: the subscription itself has expired, and Part 7 is explicit
  // that "0 days remaining" is a misleading way to say that.
  if (days <= 0) {
    return { level: "expired", kind, detail: kind === "trial" ? "Trial expired" : "Expired", remainingDays: 0 };
  }

  const level: ValidityLevel = days > 30 ? "low" : days > 7 ? "medium" : "high";

  // Cancelled but still inside the paid period: fully active, but "N days
  // remaining" reads like a renewal countdown, which is exactly the thing
  // it isn't (see access.ts's own note on this same distinction for the
  // header pill). Say what actually happens instead.
  if (access.status === "cancelled" && access.periodEnd) {
    return {
      level,
      kind,
      detail: `Active until ${formatBillingDate(access.periodEnd, timeZone)}`,
      remainingDays: days,
    };
  }

  return { level, kind, detail: `${plural(days, "day")} remaining`, remainingDays: days };
}

/**
 * The Plan Usage the Subscription page's detail panel and Overview's
 * compact widget both read — one function, so the two can never disagree.
 * Everything here is *derived*, never a stored counter: members/staff usage
 * comes from `plan_resource_count` (via the same `countResource` a write is
 * actually gated on — features/billing/limits.ts), and validity comes from
 * `ctx.billing`, itself derived from `organization_subscriptions` dates.
 * Nothing here is computed twice or cached anywhere that could drift from
 * the real count.
 *
 * Owner-only by convention (every call site already gates on `ctx.role ===
 * "owner"` before calling this) — not re-checked here, since
 * `plan_resource_count` itself only ever answers for the caller's own
 * organization regardless of role (it is membership-scoped, not
 * role-scoped), so nothing here leaks data a lower-privileged caller
 * couldn't otherwise construct from counts they can already see.
 */
export async function getPlanUsage(
  supabase: SupabaseClient<Database>,
  ctx: SessionContext,
): Promise<PlanUsage> {
  const { limits } = ctx.billing;
  const [membersUsed, staffUsed] = await Promise.all([
    countResource(supabase, ctx.organization.id, "members"),
    countResource(supabase, ctx.organization.id, "staff"),
  ]);

  return {
    members: resourceUsage(membersUsed, limits.maxMembers),
    staff: resourceUsage(staffUsed, limits.maxStaff),
    validity: validityUsage(ctx.billing, ctx.organization.default_timezone),
  };
}

/** "72 / 100" or "6 / unlimited" — the raw count line for a capped or
 * uncapped resource. */
export function resourceValueLabel(usage: ResourceUsage): string {
  return usage.limit === null ? `${usage.used} / Unlimited` : `${usage.used} / ${usage.limit}`;
}

/** The short status word next to a resource's bar — Part 7's edge cases:
 * "Limit reached" at exactly the cap, "Over limit" past it, otherwise the
 * plain percentage. */
export function resourceSublabel(usage: ResourceUsage): string {
  if (usage.limit === null) return "Unlimited";
  if (usage.used > usage.limit) return "Over limit";
  if (usage.used === usage.limit) return "Limit reached";
  return `${usage.percent ?? 0}% used`;
}

/** Maps a usage/validity level onto the app's existing three-tone system
 * (`BillingTone` — quiet sand / accent outline / filled accent) rather than
 * inventing a fourth colour: low -> neutral, medium -> warn, high/over/
 * expired -> stop. */
export function usageTone(level: UsageLevel | ValidityLevel | "unlimited"): "neutral" | "warn" | "stop" {
  if (level === "low" || level === "unlimited") return "neutral";
  if (level === "medium") return "warn";
  return "stop";
}
