import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { startOfMonthUtcIso, startOfZonedDayUtcIso } from "@/core/dates/timezone";
import { buildTodayAttendance, type TodayAttendanceSummary } from "./today-attendance";
import { getMemberAvatarUrls } from "@/core/storage/avatar-storage";
import {
  addDaysIso,
  COUNTABLE_TERM_STATUSES,
  daysBetweenIso,
  deriveMemberStatus,
  EXPIRING_SOON_DAYS,
  todayIsoInTimeZone,
} from "@/core/membership/status";

/**
 * Every count below is a count of *members*, never of subscription rows.
 *
 * A member legitimately owns several rows at once — the term they're using
 * now, a renewal booked to start when it ends, and every term they've
 * already burned through. Counting rows made one member show up twice in
 * "Active", and made members who had already renewed keep counting in
 * "Expired" alongside their new term (verified against live data: two
 * members on the Fitness centre branch were being counted as Active *and*
 * Expired simultaneously). Three further rules the row-counting version
 * got wrong, all fixed here:
 *
 *  - soft-deleted members must contribute nothing. Their subscription rows
 *    survive deletion by design (P0.4 — history is never destroyed), so
 *    they have to be filtered out at read time. That's the `members!inner`
 *    embed plus `members.deleted_at=is.null`, which makes Postgres do the
 *    join rather than costing a second round trip.
 *  - a term that hasn't started yet is a booking, not a live membership.
 *  - a row explicitly marked `expired` is expired, even though the old
 *    `status in ('active','frozen')` filter dropped those rows entirely.
 *
 * "Today" always comes from the branch's own timezone, never UTC — see
 * todayIsoInTimeZone.
 */
/** Subscription rows joined to a non-deleted member. Selecting the embed
 * with `!inner` turns it into an inner join, so a row whose member is
 * soft-deleted never comes back at all. */
const MEMBER_SCOPED_SELECT = "member_id, group_id, start_date, end_date, status, members!inner(deleted_at,status)";

type ScopedTermRow = {
  member_id: string;
  group_id: string;
  start_date: string;
  end_date: string;
  status: string;
};

/** Pulls every subscription row for a branch that belongs to a member who
 * still exists, in one round trip, paginating past PostgREST's row cap so
 * a large gym isn't silently truncated to the first page. */
async function fetchScopedTerms(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchIds: string[],
): Promise<(ScopedTermRow & { branch_id: string })[]> {
  const PAGE = 1000;
  const rows: (ScopedTermRow & { branch_id: string })[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("member_subscriptions")
      .select(`branch_id, ${MEMBER_SCOPED_SELECT}`)
      .eq("organization_id", organizationId)
      .in("branch_id", branchIds)
      .in("status", [...COUNTABLE_TERM_STATUSES])
      .is("deleted_at", null)
      .is("members.deleted_at", null)
      .eq("members.status", "active")
      .range(from, from + PAGE - 1);

    if (error) throw new Error(`Failed to load memberships: ${error.message}`);
    const page = (data ?? []) as unknown as (ScopedTermRow & { branch_id: string })[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }

  return rows;
}

export type MembershipTally = {
  activeMembers: number;
  expiringMembers: number;
  expiredMembers: number;
};

/**
 * Folds a branch's terms into per-member counts.
 *
 * Active is the set of members holding a live term today; Expiring is the
 * subset of those whose term runs out within the next 7 days; Expired is
 * every member whose term has lapsed *and* who has not since renewed —
 * disjoint from Active by construction, which is what stops one member
 * being counted in both.
 */
export function tallyMembership(terms: ScopedTermRow[], todayIso: string): MembershipTally {
  const byMember = new Map<string, ScopedTermRow[]>();
  for (const term of terms) {
    const list = byMember.get(term.member_id);
    if (list) list.push(term);
    else byMember.set(term.member_id, [term]);
  }

  let activeMembers = 0;
  let expiringMembers = 0;
  let expiredMembers = 0;

  for (const memberTerms of byMember.values()) {
    const byGroup = new Map<string, ScopedTermRow[]>();
    for (const term of memberTerms) {
      const list = byGroup.get(term.group_id);
      if (list) list.push(term);
      else byGroup.set(term.group_id, [term]);
    }
    const statuses = [...byGroup.values()].map((groupTerms) =>
      deriveMemberStatus(groupTerms, todayIso),
    );
    const hasLive = statuses.some((status) => status === "Active" || status === "Expiring" || status === "Frozen");
    if (hasLive) activeMembers += 1;
    if (statuses.includes("Expiring")) expiringMembers += 1;
    if (!hasLive && statuses.includes("Expired")) expiredMembers += 1;
  }

  return {
    activeMembers,
    expiringMembers,
    expiredMembers,
  };
}

export type OverviewStats = {
  activeMembers: number;
  totalMembers: number;
  expiringIn7Days: number;
  expiredCount: number;
};

/**
 * First biometric arrival per member for the selected day (today by default). Raw punches
 * stay untouched for audit; deduplication is display-only and is resolved in
 * the branch timezone. Returns null when this branch has no active biometric
 * device for the Overview. An explicit date keeps history accessible even
 * when the device is no longer active.
 */
export async function getTodayAttendanceSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timeZone: string,
  date?: string,
): Promise<TodayAttendanceSummary | null> {
  const today = date ?? todayIsoInTimeZone(timeZone);
  const tomorrow = addDaysIso(today, 1);
  const fromInstant = startOfZonedDayUtcIso(today, timeZone);
  const toInstant = startOfZonedDayUtcIso(tomorrow, timeZone);
  const pageSize = 1000;

  const readEvents = async () => {
    const rows: { member_id: string; event_timestamp: string }[] = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase
        .from("member_attendance_events")
        .select("member_id, event_timestamp")
        .eq("organization_id", organizationId)
        .eq("recorded_branch_id", branchId)
        .in("event_type", ["check_in", "unknown"])
        .gte("event_timestamp", fromInstant)
        .lt("event_timestamp", toInstant)
        .order("event_timestamp", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(`Failed to load attendance: ${error.message}`);
      rows.push(...(data ?? []));
      if ((data?.length ?? 0) < pageSize) return rows;
    }
  };

  const [device, events] = await Promise.all([
    supabase
      .from("biometric_devices")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle(),
    readEvents(),
  ]);
  if (device.error) throw new Error(`Failed to check Smart Access: ${device.error.message}`);
  if (!device.data && date === undefined) return null;

  const memberIds = [...new Set(events.map((event) => event.member_id))];
  const memberRows: { id: string; first_name: string; last_name: string | null }[] = [];
  for (let offset = 0; offset < memberIds.length; offset += 100) {
    const { data, error } = await supabase
      .from("members")
      .select("id, first_name, last_name")
      .eq("organization_id", organizationId)
      .in("id", memberIds.slice(offset, offset + 100));
    if (error) throw new Error(`Failed to load attendance members: ${error.message}`);
    memberRows.push(...(data ?? []));
  }

  return buildTodayAttendance(
    events.map((event) => ({ memberId: event.member_id, timestamp: event.event_timestamp })),
    memberRows.map((member) => ({
      id: member.id,
      name: `${member.first_name} ${member.last_name ?? ""}`.trim(),
    })),
    timeZone,
  );
}

/**
 * `status = "active"` throughout this file (not `.in("status", ["active",
 * "frozen"])`, which every count here used before freeze/unfreeze existed)
 * deliberately excludes frozen memberships — a paused membership isn't
 * live, so it shouldn't count as Active, show up as Expiring, or trigger a
 * renewal reminder. The one place that still includes "frozen" is the
 * overlap check in sellMembershipCore, where a frozen term still
 * legitimately occupies its date range.
 *
 * None of the counts in this file account for organizations.
 * grace_period_days. Membership badges and counts use the expiry date;
 * the cron's expired-notice email applies the grace period independently.
 *
 * All counts run through the caller's RLS-scoped client — a branch this
 * user can't see contributes nothing, same as any other query in the app.
 */
export async function getOverviewStats(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
  timezone: string,
): Promise<OverviewStats> {
  if (!branchId) {
    return { activeMembers: 0, totalMembers: 0, expiringIn7Days: 0, expiredCount: 0 };
  }

  const todayStr = todayIsoInTimeZone(timezone);

  const [totalMembers, terms] = await Promise.all([
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .eq("status", "active"),
    fetchScopedTerms(supabase, organizationId, [branchId]),
  ]);

  if (totalMembers.error) throw new Error(`Failed to count members: ${totalMembers.error.message}`);

  const tally = tallyMembership(terms, todayStr);

  return {
    totalMembers: totalMembers.count ?? 0,
    activeMembers: tally.activeMembers,
    expiringIn7Days: tally.expiringMembers,
    expiredCount: tally.expiredMembers,
  };
}

export type RevenueSummary = {
  /** Net for the period: `grossMinor - refundedMinor`. This is the headline
   * "Collected" figure. */
  collectedMinor: number;
  /** Everything taken in the period, before refunds — including payments
   * that were later refunded, because they genuinely were collected then. */
  grossMinor: number;
  /** Refunds that *happened* in this period, whenever the original payment
   * was taken. Zero for most periods; surfaced so the Collected card can
   * explain a gap between gross and net rather than just showing a smaller
   * number than the owner expects. */
  refundedMinor: number;
  pendingMinor: number;
  pendingCount: number;
  currency: string;
};

export const EMPTY_REVENUE: RevenueSummary = {
  collectedMinor: 0,
  grossMinor: 0,
  refundedMinor: 0,
  pendingMinor: 0,
  pendingCount: 0,
  currency: "INR",
};

/**
 * Sums this calendar month's succeeded payments plus everything still
 * pending confirmation, for the Overview/Payments "Collected" cards.
 *
 * Financial totals are owner-only (P0.2), so this is never called for a
 * staff or trainer session — see `canSeeFinancialReports` in
 * src/core/auth/permissions.ts and the callers that gate on it. RLS is the
 * real boundary; this is the second lock, not the only one.
 *
 * `timeZone` should be the gym's own (organizations.default_timezone, or
 * the branch's) — "this month" is evaluated as that gym observes it, and
 * resolved to a real instant, since `paid_at` is a timestamptz and a bare
 * date string would be read as midnight UTC. See startOfMonthUtcIso.
 */
export async function getRevenueSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
  timeZone: string,
): Promise<RevenueSummary> {
  if (!branchId) return EMPTY_REVENUE;

  const monthStart = startOfMonthUtcIso(timeZone);

  // Gross deliberately includes rows now marked `refunded`. A payment taken
  // in June and refunded in July WAS collected in June, and June's figure
  // must not change afterwards — the old `.eq("status","succeeded")` filter
  // silently removed it from the original month and recorded it nowhere
  // else, so a month's reported revenue quietly shrank whenever a later
  // refund was issued (audit finding H-3: Demo Gym's June went from ₹30,952
  // to ₹28,152 with no line item anywhere explaining the difference).
  const [collected, refunds, pending] = await Promise.all([
    supabase
      .from("payments")
      .select("amount_minor, currency")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .in("status", ["succeeded", "refunded"])
      .gte("paid_at", monthStart),
    // Refunds are attributed to when the refund happened, not to when the
    // original payment was taken — which is what puts them in the period the
    // money actually left the till.
    supabase
      .from("payments")
      .select("amount_minor, currency")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "refunded")
      .gte("refunded_at", monthStart),
    supabase
      .from("payments")
      .select("amount_minor, currency, members!inner(status, deleted_at)")
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .eq("status", "pending_confirmation")
      .eq("members.status", "active")
      .is("members.deleted_at", null),
  ]);

  if (collected.error) throw new Error(`Failed to load revenue: ${collected.error.message}`);
  if (refunds.error) throw new Error(`Failed to load revenue: ${refunds.error.message}`);
  if (pending.error) throw new Error(`Failed to load revenue: ${pending.error.message}`);

  const grossMinor = (collected.data ?? []).reduce((sum, p) => sum + p.amount_minor, 0);
  const refundedMinor = (refunds.data ?? []).reduce((sum, p) => sum + p.amount_minor, 0);
  const pendingRows = pending.data ?? [];
  const pendingMinor = pendingRows.reduce((sum, p) => sum + p.amount_minor, 0);
  const currency = collected.data?.[0]?.currency ?? pendingRows[0]?.currency ?? "INR";

  return {
    collectedMinor: grossMinor - refundedMinor,
    grossMinor,
    refundedMinor,
    pendingMinor,
    pendingCount: pendingRows.length,
    currency,
  };
}

export type BranchStripItem = { id: string; name: string; active: number; expiring: number };

export type OverviewMembershipSnapshot = {
  stats: OverviewStats;
  branchStrip: BranchStripItem[];
  lapsed: LapsedSummary;
};

/** One request-scoped membership read for the three Overview sections that
 * use the same term rows. Previously stats, branch strip and lapsed each
 * fetched overlapping member_subscriptions independently. */
export async function getOverviewMembershipSnapshot(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string,
  timezone: string,
  branches: { id: string; name: string; timezone: string }[],
): Promise<OverviewMembershipSnapshot> {
  const branchIds = [...new Set([branchId, ...branches.map((branch) => branch.id)])];
  const [totalMembers, terms] = await Promise.all([
    supabase
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("branch_id", branchId)
      .is("deleted_at", null)
      .eq("status", "active"),
    fetchScopedTerms(supabase, organizationId, branchIds),
  ]);
  if (totalMembers.error) throw new Error(`Failed to count members: ${totalMembers.error.message}`);

  const byBranch = groupByBranch(terms);
  const selectedTerms = byBranch.get(branchId) ?? [];
  const selectedTally = tallyMembership(selectedTerms, todayIsoInTimeZone(timezone));

  return {
    stats: {
      totalMembers: totalMembers.count ?? 0,
      activeMembers: selectedTally.activeMembers,
      expiringIn7Days: selectedTally.expiringMembers,
      expiredCount: selectedTally.expiredMembers,
    },
    branchStrip: branches.map((branch) => {
      const tally = tallyMembership(
        byBranch.get(branch.id) ?? [],
        todayIsoInTimeZone(branch.timezone),
      );
      return {
        id: branch.id,
        name: branch.name,
        active: tally.activeMembers,
        expiring: tally.expiringMembers,
      };
    }),
    lapsed: summarizeLapsed(selectedTerms, todayIsoInTimeZone(timezone)),
  };
}

/** Active + expiring-in-7-days member counts for every branch in the org,
 * for the Overview "Across branches" strip. One query for all branches,
 * tallied per branch through the same `tallyMembership` the Overview tiles
 * use, so a branch card and that branch's own Overview can never disagree. */
export async function getBranchStrip(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branches: { id: string; name: string; timezone: string }[],
): Promise<BranchStripItem[]> {
  if (branches.length === 0) return [];

  const terms = await fetchScopedTerms(
    supabase,
    organizationId,
    branches.map((b) => b.id),
  );
  const byBranch = groupByBranch(terms);

  return branches.map((b) => {
    const tally = tallyMembership(byBranch.get(b.id) ?? [], todayIsoInTimeZone(b.timezone));
    return { id: b.id, name: b.name, active: tally.activeMembers, expiring: tally.expiringMembers };
  });
}

function groupByBranch<T extends { branch_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const list = map.get(r.branch_id);
    if (list) list.push(r);
    else map.set(r.branch_id, [r]);
  }
  return map;
}

export type BranchStatsItem = {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  active: number;
  expiring: number;
  revenueMinor: number;
};

/** Like `getBranchStrip`, plus this month's collected revenue — the
 * Branches screen's stat cards. Kept separate so the Overview strip and the
 * branch-switch sheet don't pay for the extra payments query (which they
 * also must not run at all for a non-owner — see the `includeRevenue`
 * flag, set by the caller from `ctx.role`). */
export async function getBranchStats(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branches: { id: string; name: string; timezone: string; currency: string }[],
  includeRevenue: boolean,
): Promise<BranchStatsItem[]> {
  if (branches.length === 0) return [];

  const branchIds = branches.map((b) => b.id);
  // Revenue is queried per branch (not batched with one shared monthStart
  // like the terms above) because "this month" has to be evaluated in
  // *that branch's own* timezone — branches can have distinct timezones
  // (branches.timezone, independently editable from the org default), so a
  // single shared boundary would misattribute a payment taken near
  // midnight for any branch not on that one timezone.
  const [terms, ...revenueResults] = await Promise.all([
    fetchScopedTerms(supabase, organizationId, branchIds),
    ...branches.map((b) =>
      includeRevenue
        ? supabase
            .from("payments")
            .select("amount_minor")
            .eq("organization_id", organizationId)
            .eq("branch_id", b.id)
            .eq("status", "succeeded")
            .gte("paid_at", startOfMonthUtcIso(b.timezone))
        : Promise.resolve({ data: [], error: null }),
    ),
  ]);

  for (const r of revenueResults) {
    if (r.error) throw new Error(`Failed to load branch stats: ${r.error.message}`);
  }

  const byBranch = groupByBranch(terms);
  const revenueByBranch = new Map<string, number>();
  branches.forEach((b, i) => {
    const rows = revenueResults[i].data ?? [];
    revenueByBranch.set(
      b.id,
      rows.reduce((sum, r) => sum + r.amount_minor, 0),
    );
  });

  return branches.map((b) => {
    const tally = tallyMembership(byBranch.get(b.id) ?? [], todayIsoInTimeZone(b.timezone));
    return {
      id: b.id,
      name: b.name,
      timezone: b.timezone,
      currency: b.currency,
      active: tally.activeMembers,
      expiring: tally.expiringMembers,
      revenueMinor: revenueByBranch.get(b.id) ?? 0,
    };
  });
}

export type ExpiringSoonItem = {
  subscriptionId: string;
  memberId: string;
  name: string;
  phone: string | null;
  /** Display-ready photo URL (signed for R2), or null when there is no photo. */
  avatarUrl: string | null;
  plan: string;
  endsOn: string;
  daysLeft: number;
};

/** The soonest-expiring live memberships on this branch, for the Overview
 * "Expiring this week" list. Bounded to terms that have actually started
 * and to members who still exist, so it lists exactly the members the
 * "Expiring in 7 days" tile counts. */
export async function getExpiringSoon(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
  timezone: string,
  limit = 5,
): Promise<ExpiringSoonItem[]> {
  if (!branchId) return [];

  const todayStr = todayIsoInTimeZone(timezone);
  const in7DaysStr = addDaysIso(todayStr, EXPIRING_SOON_DAYS);

  const { data: subs, error } = await supabase
    .from("member_subscriptions")
    .select("id, member_id, group_id, start_date, end_date, status, plan_name_snapshot, members!inner(deleted_at,status)")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .eq("status", "active")
    .is("deleted_at", null)
    .is("members.deleted_at", null)
    .eq("members.status", "active")
    .lte("start_date", todayStr)
    .gte("end_date", todayStr)
    .lte("end_date", in7DaysStr)
    .order("end_date", { ascending: true });

  if (error) throw new Error(`Failed to load expiring memberships: ${error.message}`);
  if (!subs || subs.length === 0) return [];

  // The row ending this week remains in history after a renewal. Load the
  // rest of each candidate's same-group timeline and ask the shared status
  // resolver whether that expiry is still real. Applying `limit` before
  // this filter could return an empty card while later, genuinely-expiring
  // members were hidden behind already-renewed rows.
  const { data: candidateTerms, error: candidateTermsError } = await supabase
    .from("member_subscriptions")
    .select("member_id, group_id, start_date, end_date, status")
    .eq("organization_id", organizationId)
    .eq("branch_id", branchId)
    .is("deleted_at", null)
    .in(
      "member_id",
      [...new Set(subs.map((s) => s.member_id))],
    );
  if (candidateTermsError) throw new Error(`Failed to load expiring memberships: ${candidateTermsError.message}`);

  const termsByTrack = new Map<string, NonNullable<typeof candidateTerms>>();
  for (const term of candidateTerms ?? []) {
    const key = `${term.member_id}:${term.group_id}`;
    const list = termsByTrack.get(key);
    if (list) list.push(term);
    else termsByTrack.set(key, [term]);
  }
  const genuinelyExpiring = subs
    .filter((sub) => deriveMemberStatus(termsByTrack.get(`${sub.member_id}:${sub.group_id}`) ?? [], todayStr) === "Expiring")
    .slice(0, limit);
  if (genuinelyExpiring.length === 0) return [];

  const { data: members, error: membersError } = await supabase
    .from("members")
    .select("id, first_name, last_name, phone_e164, avatar_path, avatar_url")
    .eq("status", "active")
    .is("deleted_at", null)
    .in(
      "id",
      genuinelyExpiring.map((s) => s.member_id),
    );

  if (membersError) throw new Error(`Failed to load expiring memberships: ${membersError.message}`);

  const byId = new Map((members ?? []).map((m) => [m.id, m]));
  // Same resolution as the member page: a bare key becomes a display URL
  // through the active storage provider, a legacy full URL passes through.
  const avatarUrls = await getMemberAvatarUrls(
    supabase,
    organizationId,
    genuinelyExpiring.map((s) => {
      const m = byId.get(s.member_id);
      return m ? (m.avatar_path ?? m.avatar_url) : null;
    }),
  );

  return genuinelyExpiring.map((s, index) => {
    const m = byId.get(s.member_id);
    return {
      subscriptionId: s.id,
      memberId: s.member_id,
      name: m ? `${m.first_name} ${m.last_name ?? ""}`.trim() : "Unknown member",
      phone: m?.phone_e164 ?? null,
      avatarUrl: avatarUrls[index] ?? null,
      plan: s.plan_name_snapshot,
      endsOn: s.end_date,
      // Query is already bounded to [todayStr, in7DaysStr], so this is >= 0.
      daysLeft: daysBetweenIso(todayStr, s.end_date),
    };
  });
}

export type LapsedSummary = { total: number; last30Days: number };

/** Expired-*member* counts for the Overview "Lapsed memberships" card —
 * members whose term ran out and who haven't renewed since. `total` is the
 * same number as the Expired tile by construction (both come from
 * `tallyMembership`), which it previously wasn't. */
export async function getLapsedSummary(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  branchId: string | null,
  timezone: string,
): Promise<LapsedSummary> {
  if (!branchId) return { total: 0, last30Days: 0 };

  const todayStr = todayIsoInTimeZone(timezone);
  const terms = await fetchScopedTerms(supabase, organizationId, [branchId]);
  return summarizeLapsed(terms, todayStr);
}

/**
 * Who counts as lapsed, decided by the same per-group `deriveMemberStatus`
 * `tallyMembership` uses — so this card's `total` cannot disagree with the
 * Expired tile. It used to run its own "is this term live?" check with
 * `end_date >= today`, which still treats the expiry day as live: a member
 * whose term ended today was Expired in the tile and missing here.
 */
export function summarizeLapsed(terms: ScopedTermRow[], todayStr: string): LapsedSummary {
  const cutoff = addDaysIso(todayStr, -30);

  const byMember = new Map<string, ScopedTermRow[]>();
  for (const t of terms) {
    const list = byMember.get(t.member_id);
    if (list) list.push(t);
    else byMember.set(t.member_id, [t]);
  }

  let total = 0;
  let last30Days = 0;
  for (const memberTerms of byMember.values()) {
    const byGroup = new Map<string, ScopedTermRow[]>();
    for (const t of memberTerms) {
      const list = byGroup.get(t.group_id);
      if (list) list.push(t);
      else byGroup.set(t.group_id, [t]);
    }
    const statuses = [...byGroup.values()].map((groupTerms) => deriveMemberStatus(groupTerms, todayStr));
    const hasLive = statuses.some((s) => s === "Active" || s === "Expiring" || s === "Frozen");
    if (hasLive || !statuses.includes("Expired")) continue;

    // When they lapsed: the latest end among terms that have actually run out.
    let lapsedOn: string | null = null;
    for (const t of memberTerms) {
      const ranOut = t.status === "expired" || t.end_date <= todayStr;
      if (ranOut && (!lapsedOn || t.end_date > lapsedOn)) lapsedOn = t.end_date;
    }
    total += 1;
    if (lapsedOn && lapsedOn >= cutoff) last30Days += 1;
  }

  return { total, last30Days };
}
