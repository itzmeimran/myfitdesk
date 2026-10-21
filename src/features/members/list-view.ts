import type { MemberListItem } from "@/features/members/queries";
import { resolveMembersPageSize } from "@/features/preferences/member-page-size";

/**
 * The Members list's filter / sort / search / page rules, pure and shared by
 * the server page (KPIs, plan options) and the client list that applies them
 * in the browser. They used to run in the Server Component, so every filter,
 * sort, page change and search keystroke cost a full server render that
 * re-fetched the whole branch. The URL still holds the state (`?status=`,
 * `?sort=`, `?page=` …) so links and the back button keep working; it is
 * written with the History API, which Next syncs into `useSearchParams`
 * without a server request.
 */

export const MEMBER_STATUSES: readonly string[] = ["Active", "Expiring", "Expired", "Frozen"];
export const MEMBER_SORT_KEYS = [
  "newest",
  "oldest",
  "name_asc",
  "name_desc",
  "expiring_soon",
  "recently_expired",
] as const;
export type MemberSortKey = (typeof MEMBER_SORT_KEYS)[number];

export type MembersView = {
  q: string;
  status: string | null;
  plan: string | null;
  expiryFrom: string | null;
  expiryTo: string | null;
  joinFrom: string | null;
  joinTo: string | null;
  payDue: boolean;
  sort: MemberSortKey;
  page: number;
  pageSize: number;
};

type ParamReader = { get(name: string): string | null };

export function parseMembersView(params: ParamReader, preferredPageSize: number): MembersView {
  const text = (name: string) => params.get(name)?.trim() || null;
  const status = text("status");
  const sort = params.get("sort") ?? "";
  return {
    q: params.get("q")?.trim() ?? "",
    status: status && MEMBER_STATUSES.includes(status) ? status : null,
    plan: text("plan"),
    expiryFrom: text("expiryFrom"),
    expiryTo: text("expiryTo"),
    joinFrom: text("joinFrom"),
    joinTo: text("joinTo"),
    payDue: params.get("pay") === "due",
    sort: (MEMBER_SORT_KEYS as readonly string[]).includes(sort) ? (sort as MemberSortKey) : "newest",
    page: Math.max(1, Number(params.get("page")) || 1),
    pageSize: resolveMembersPageSize(params.get("pageSize") ?? undefined, preferredPageSize),
  };
}

/** Name (full, so "Priya Sharma" matches), phone, member ID and email —
 * the fields the search box promises. Case-insensitive substring, like the
 * server's ILIKE it replaces. */
export function matchesMemberSearch(m: MemberListItem, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return [m.name, m.phone, m.memberCode, m.email].some((v) => v?.toLowerCase().includes(needle));
}

export function hasActiveMemberFilters(v: MembersView): boolean {
  return Boolean(v.q || v.status || v.plan || v.expiryFrom || v.expiryTo || v.joinFrom || v.joinTo || v.payDue);
}

export function filterMembers(
  items: MemberListItem[],
  v: MembersView,
  dueMemberIds: ReadonlySet<string>,
): MemberListItem[] {
  return items.filter(
    (m) =>
      matchesMemberSearch(m, v.q) &&
      (!v.status || m.status === v.status) &&
      (!v.plan || m.planName === v.plan) &&
      (!v.expiryFrom || (m.endsOn !== null && m.endsOn >= v.expiryFrom)) &&
      (!v.expiryTo || (m.endsOn !== null && m.endsOn <= v.expiryTo)) &&
      (!v.joinFrom || m.joinedOn >= v.joinFrom) &&
      (!v.joinTo || m.joinedOn <= v.joinTo) &&
      (!v.payDue || dueMemberIds.has(m.id)),
  );
}

/** "Newest added" is the fetch order (`created_at desc`), so it costs nothing;
 * filtering never disturbs relative order. */
export function sortMembers(items: MemberListItem[], sort: MemberSortKey, todayIso: string): MemberListItem[] {
  if (sort === "newest") return items;
  const copy = [...items];
  switch (sort) {
    case "oldest":
      copy.sort((a, b) => a.joinedOn.localeCompare(b.joinedOn) || a.name.localeCompare(b.name));
      break;
    case "name_asc":
      copy.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case "name_desc":
      copy.sort((a, b) => b.name.localeCompare(a.name));
      break;
    case "expiring_soon":
      // Live/upcoming terms ending soonest first, already-expired terms
      // after that (oldest expiry within that group), "No plan" last.
      copy.sort((a, b) => {
        const ra = expiringRank(a, todayIso);
        const rb = expiringRank(b, todayIso);
        return ra !== rb ? ra - rb : (a.endsOn ?? "").localeCompare(b.endsOn ?? "");
      });
      break;
    case "recently_expired":
      // Most recently lapsed first, then live/upcoming terms, "No plan" last.
      copy.sort((a, b) => {
        const ra = recentlyExpiredRank(a, todayIso);
        const rb = recentlyExpiredRank(b, todayIso);
        if (ra !== rb) return ra - rb;
        return ra === 0
          ? (b.endsOn ?? "").localeCompare(a.endsOn ?? "")
          : (a.endsOn ?? "").localeCompare(b.endsOn ?? "");
      });
      break;
  }
  return copy;
}

function expiringRank(m: MemberListItem, todayIso: string): number {
  if (!m.endsOn) return 2;
  return m.endsOn <= todayIso ? 1 : 0;
}

function recentlyExpiredRank(m: MemberListItem, todayIso: string): number {
  if (!m.endsOn) return 2;
  return m.endsOn <= todayIso ? 0 : 1;
}

export function paginateMembers<T>(items: T[], page: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  return { page: current, items: items.slice((current - 1) * pageSize, current * pageSize) };
}

/** Writes Members list params into the URL without a server request (Next
 * syncs History API calls into `useSearchParams`). `page` resets unless it
 * is the thing being set. `replace` keeps search keystrokes out of history. */
export function writeMembersParams(
  current: { toString(): string },
  next: Record<string, string | null>,
  options: { replace?: boolean } = {},
): void {
  const params = new URLSearchParams(current.toString());
  for (const [key, value] of Object.entries(next)) {
    if (value === null || value === "") params.delete(key);
    else params.set(key, value);
  }
  if (!("page" in next)) params.delete("page");
  const qs = params.toString();
  const url = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
  if (options.replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
}
