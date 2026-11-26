import {
  OverviewIcon,
  NotificationsIcon,
  MembersIcon,
  PaymentsIcon,
  PlansIcon,
  BranchesIcon,
  RolesIcon,
  ReportsIcon,
  SubscriptionIcon,
  AuditLogIcon,
  SettingsIcon,
  AddIcon,
  ReceiptIcon,
  InventoryIcon,
  ExpensesIcon,
  LeadsIcon,
  WhatsAppIcon,
  OperationsIcon,
  TrendUpIcon,
  WarningIcon,
  RecurringIcon,
  type IconType,
} from "@/core/ui/icons";
import { REPORT_CATEGORIES, type ReportCategoryId } from "@/features/financial-reports/catalog";

// Plain data, deliberately NOT in a "use client" file. dashboard-chrome.tsx (a
// Client Component) and layout.tsx (a Server Component, for its Suspense
// fallback) both need this array as real data — importing a non-component
// value export from a "use client" module into a Server Component doesn't
// give you the array back, it gives you a client reference, which breaks
// `.map()` at runtime with no type error (found by browser-testing, not
// tsc/eslint/build, which are all silent about it).
//
// `icon` holds the component *reference* (not JSX), so this stays a plain
// `.ts` data module. The icons are Lucide, from the single app-wide family
// in @/core/ui/icons — they replaced the typographic glyphs ("◫", "▤", "₹",
// "◈") this nav used to draw, which were geometric shapes rather than
// anything that said "Members" or "Roles".

export type NavChild = {
  href: string;
  label: string;
  icon?: IconType;
  /** Same rule as NavItem.roles — presentation only; RLS/the route is the gate. */
  roles?: readonly string[];
  /** A real count shown as plain muted text on the right. Not currently
   * used by anything live — see `reportCategoryId` for the Financial
   * Reports children, which get a live accent badge instead. */
  count?: number;
  /** Set on each Financial Reports category child. NavList looks this up
   * against ReportBadgesProvider's live per-category "unseen activity"
   * count (migration 0061) instead of rendering `count` as a static
   * number — see that migration's own comment for what "unseen" means. */
  reportCategoryId?: ReportCategoryId;
  /** Active even when this child's query param is absent from the URL — the
   * first report category, which is what bare /dashboard/reports shows. */
  isDefault?: boolean;
};

export type NavItem = {
  /** Stable React key. Groups have no href of their own, so this can't be it. */
  key: string;
  label: string;
  icon: IconType;
  /** Present for a plain link; absent for a group. */
  href?: string;
  /** Roles allowed to see the item at all. Omitted means everyone.
   *
   * This is presentation only — hiding a link is never the access control.
   * Financial Reports is owner-only because aggregate takings are (P0.2,
   * `canSeeFinancialReports`), and the route itself refuses a staff or
   * trainer session independently of this list. */
  roles?: readonly string[];
  /** A real, static count shown as a filled pill beside the label. Not
   * currently used by anything — Financial Reports used to carry its fixed
   * report-type total here (REPORT_COUNT) until it became a live badge; see
   * `liveBadgeFromChildren`. */
  badge?: number;
  /** True for the Financial Reports group: its pill is the *sum* of its
   * own children's live `reportCategoryId` counts (ReportBadgesProvider),
   * recomputed by NavList on every render — not a static `badge` number. */
  liveBadgeFromChildren?: boolean;
  /** Present for a group: the links it expands to. */
  children?: NavChild[];
};

// Grouped to match the imported "Financial Reports UI Redesign" design's
// sidebar — People, Financial Reports and Administration are its own
// groupings; Operations holds the day-to-day money/stock/outreach screens the
// design's mockup didn't place (owner decision, 2026-09-11). Overview and
// Notifications stay flat so the live unread badge is never hidden inside a
// collapsed group.
const REPORT_CATEGORY_ICONS: Record<ReportCategoryId, IconType> = {
  revenue: PaymentsIcon,
  memberships: PlansIcon,
  sales: InventoryIcon,
  expenses: TrendUpIcon,
  accounts: BranchesIcon,
};

export const NAV_ITEMS: NavItem[] = [
  { key: "overview", href: "/dashboard", label: "Overview", icon: OverviewIcon },
  { key: "notifications", href: "/dashboard/notifications", label: "Notifications", icon: NotificationsIcon },
  {
    key: "people",
    label: "People",
    icon: MembersIcon,
    children: [
      { href: "/dashboard/members", label: "Members", icon: MembersIcon },
      // Owner+staff, matching leads_select — a trainer has no reason to see
      // the sales pipeline any more than they see payments.
      { href: "/dashboard/leads", label: "Leads", icon: LeadsIcon, roles: ["owner", "staff"] },
      { href: "/dashboard/plans", label: "Plans", icon: PlansIcon },
    ],
  },
  {
    key: "operations",
    label: "Operations",
    icon: OperationsIcon,
    children: [
      // Owner+staff, matching payments_select (0025) — a trainer has zero
      // payment access at all (trainer-roles audit #4), so the link is
      // hidden the same way every other owner/staff-only screen already is
      // rather than leading to a page RLS quietly empties out.
      { href: "/dashboard/payments", label: "Payments", icon: PaymentsIcon, roles: ["owner", "staff"] },
      // Owner+staff, matching members_select — a tighter, per-member view of
      // exactly who is about to lapse or just did, with a one-tap manual
      // WhatsApp link plus the automated-message toggle (owner-only within
      // the page itself). Sits beside Bulk Reminders rather than replacing
      // it: this is a daily follow-up list, Bulk Reminders is a mass send.
      { href: "/dashboard/expiry-watch", label: "Expiry Watch", icon: WarningIcon, roles: ["owner", "staff"] },
      { href: "/dashboard/follow-up", label: "Follow-up queue", icon: RecurringIcon, roles: ["owner", "staff"] },
      // Owner-only, matching the page's own gate and the owner-only RLS on
      // whatsapp_integrations/credits/bulk_communication_runs (0059). This one
      // nav entry now reaches the whole WhatsApp module, including Bulk
      // Messages (its own tab) — "Bulk Reminders" used to be a separate nav
      // item pointing at /dashboard/communications, which folded in here as
      // part of the module's tab-based redesign; that route now just
      // redirects (see next.config.ts) so old links/bookmarks keep working.
      // It moved out of Settings into Operations for the same reason it was
      // never a one-off settings form — reaching members is a day-to-day job
      // (owner decision, 2026-09-13).
      { href: "/dashboard/whatsapp", label: "WhatsApp", icon: WhatsAppIcon, roles: ["owner"] },
      // Owner+staff, matching inventory_products_select — staff record sales,
      // an owner manages the catalogue/purchases/adjustments.
      { href: "/dashboard/inventory", label: "Inventory", icon: InventoryIcon, roles: ["owner", "staff"] },
      // Owner-only, matching expenses_all_owner — one level more sensitive
      // than payments, same rule as Financial Reports/Subscription/Activity.
      { href: "/dashboard/expenses", label: "Expenses", icon: ExpensesIcon, roles: ["owner"] },
    ],
  },
  {
    // The aggregate view of exactly the data Operations lists one row at a
    // time. Its children are the report *categories* (catalog.ts); the
    // report itself is picked by tabs on the page, not a third nav level.
    key: "reports",
    // Shortened from "Financial Reports" — that label truncated to
    // "Financial R…" in the sidebar even at full width (14px bold text in a
    // 240px rail leaves too little room once the icon/padding/badge/chevron
    // are accounted for). "Financials" says the same thing and fits (sidebar
    // audit, 2026-09-24 — checked against the same 240px rail). The route,
    // page headers and every reference elsewhere in the app keep saying
    // "Financial Reports" — this is a sidebar-label-only change.
    label: "Financials",
    icon: ReportsIcon,
    roles: ["owner"],
    liveBadgeFromChildren: true,
    children: REPORT_CATEGORIES.map((c, i) => ({
      href: `/dashboard/reports?cat=${c.id}`,
      label: c.name,
      icon: REPORT_CATEGORY_ICONS[c.id],
      reportCategoryId: c.id,
      isDefault: i === 0,
    })),
  },
  {
    key: "administration",
    label: "Administration",
    icon: SettingsIcon,
    children: [
      { href: "/dashboard/branches", label: "Branches", icon: BranchesIcon },
      { href: "/dashboard/staff", label: "Roles", icon: RolesIcon },
      // Owner-only for the same reason billing itself is (dashboard/billing/
      // page.tsx): what the gym pays MyFitDesk isn't staff/trainer business,
      // same rule that already makes gym revenue owner-only (migration 0025).
      // The read-only banner (BillingBanner) still tells everyone why writes
      // are paused, independent of whether they can see this menu item.
      { href: "/dashboard/billing", label: "Subscription", icon: SubscriptionIcon, roles: ["owner"] },
      // H-9's owner-facing screen: audit_log (migration 0042) is readable
      // only by an owner (audit_log_select_owner) — hiding the link is
      // presentation, RLS is the gate.
      { href: "/dashboard/audit-log", label: "Activity", icon: AuditLogIcon, roles: ["owner"] },
      { href: "/dashboard/settings", label: "Settings", icon: SettingsIcon },
    ],
  },
];

const allowed = (roles: readonly string[] | undefined, role: string) => !roles || roles.includes(role);

/** The nav items a given role may see — children filtered too, and a group
 * left with no visible children dropped entirely rather than shown empty.
 * Used by both navigation surfaces (the md+ sidebar and the phone drawer) so
 * they can never disagree about what exists. */
export function navItemsForRole(role: string): NavItem[] {
  return NAV_ITEMS.filter((item) => allowed(item.roles, role)).flatMap((item) => {
    if (!item.children) return [item];
    const children = item.children.filter((c) => allowed(c.roles, role));
    return children.length > 0 ? [{ ...item, children }] : [];
  });
}

/** Whether `href` is the page the user is on. A path matches itself and its
 * sub-routes (/dashboard/members/new keeps Members active) — except the bare
 * /dashboard, which would otherwise match everything. Query params in `href`
 * must match too, with `isDefault` letting an absent param count as a match. */
export function isNavHrefActive(
  href: string,
  pathname: string,
  searchParams: { get(name: string): string | null },
  isDefault = false,
): boolean {
  const [path, query] = href.split("?");
  const pathMatches =
    path === "/dashboard" ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
  if (!pathMatches) return false;
  if (!query) return true;
  for (const [key, value] of new URLSearchParams(query)) {
    const current = searchParams.get(key);
    if (current === null ? !isDefault : current !== value) return false;
  }
  return true;
}

/** Carries the active `?branch=` forward onto a nav href, whether or not the
 * href already has a query string of its own. */
export function withBranchParam(href: string, branch: string | null): string {
  if (!branch) return href;
  return `${href}${href.includes("?") ? "&" : "?"}branch=${encodeURIComponent(branch)}`;
}

// P4.3: the design's 5-item mobile nav — Overview / Members / New Payment /
// Transactions / Plans. "More" is gone: it only ever duplicated what the
// header's hamburger button already opens (same drawer, same state in
// dashboard-chrome.tsx), so removing it from here loses no reachability,
// just the redundant second entry point. "New Payment" is a quick action,
// not a page — it opens AddPaymentGlobalSheet's search-and-record sheet
// directly from wherever the user already is, the same component and flow
// the header's own payment button already uses (see AddPaymentGlobalSheet's
// `stacked` prop for the icon-over-label bottom-tab rendering).
export type BottomTab =
  | { kind: "link"; href: string; label: string; icon: IconType }
  | { kind: "new-payment"; label: string; icon: IconType };

export const BOTTOM_TABS: BottomTab[] = [
  { kind: "link", href: "/dashboard", label: "Overview", icon: OverviewIcon },
  { kind: "link", href: "/dashboard/members", label: "Members", icon: MembersIcon },
  { kind: "new-payment", label: "New Payment", icon: AddIcon },
  { kind: "link", href: "/dashboard/payments", label: "Transactions", icon: ReceiptIcon },
  { kind: "link", href: "/dashboard/plans", label: "Plans", icon: PlansIcon },
];
