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
  type IconType,
} from "@/core/ui/icons";
import { REPORT_CATEGORIES, REPORT_COUNT } from "@/features/financial-reports/catalog";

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
export type NavItem = {
  href: string;
  label: string;
  icon: IconType;
  /** Roles allowed to see the item at all. Omitted means everyone.
   *
   * This is presentation only — hiding a link is never the access control.
   * Financial Reports is owner-only because aggregate takings are (P0.2,
   * `canSeeFinancialReports`), and the route itself refuses a staff or
   * trainer session independently of this list. */
  roles?: readonly string[];
  /** A real count shown as a filled pill next to the label — currently only
   * Financial Reports (total report count). Never a placeholder/decorative
   * number: if it's shown, it's `REPORT_COUNT` from catalog.ts. */
  badge?: number;
  /** Sub-links shown when this item is expanded in the sidebar/drawer —
   * currently only Financial Reports uses this, for its 5 report
   * categories (see catalog.ts). `cat` is the `?cat=` value each link
   * navigates to; `count` is that category's own report count, shown as
   * plain muted text (not a pill — only the parent's total gets one, per
   * the imported design). The report itself is picked by tabs on the page,
   * not by a third nav level, so children never nest further. */
  children?: { cat: string; label: string; count: number }[];
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: OverviewIcon },
  { href: "/dashboard/notifications", label: "Notifications", icon: NotificationsIcon },
  { href: "/dashboard/members", label: "Members", icon: MembersIcon },
  // Owner+staff, matching leads_select — a trainer has no reason to see the
  // sales pipeline any more than they see payments.
  { href: "/dashboard/leads", label: "Leads", icon: LeadsIcon, roles: ["owner", "staff"] },
  { href: "/dashboard/payments", label: "Payments", icon: PaymentsIcon },
  // Sits directly after Payments: it is the aggregate view of exactly the
  // data that screen lists one row at a time. Expandable — see NavItem's
  // `children` doc comment — into the 5 categories from catalog.ts, matching
  // the grouping/hierarchy of the imported "Financial Reports UI Redesign"
  // design (only this one nav item was restructured; every other item here
  // stays exactly where it was, per the brief).
  {
    href: "/dashboard/reports",
    label: "Financial Reports",
    icon: ReportsIcon,
    roles: ["owner"],
    badge: REPORT_COUNT,
    children: REPORT_CATEGORIES.map((c) => ({ cat: c.id, label: c.name, count: c.reports.length })),
  },
  { href: "/dashboard/plans", label: "Plans", icon: PlansIcon },
  // Owner+staff, matching inventory_products_select — staff record sales,
  // an owner manages the catalogue/purchases/adjustments.
  { href: "/dashboard/inventory", label: "Inventory", icon: InventoryIcon, roles: ["owner", "staff"] },
  // Owner-only, matching expenses_all_owner — one level more sensitive than
  // payments, same rule as Financial Reports/Subscription/Activity above.
  { href: "/dashboard/expenses", label: "Expenses", icon: ExpensesIcon, roles: ["owner"] },
  { href: "/dashboard/branches", label: "Branches", icon: BranchesIcon },
  { href: "/dashboard/staff", label: "Roles", icon: RolesIcon },
  // Owner-only for the same reason billing itself is (dashboard/billing/
  // page.tsx): what the gym pays MyFitDesk isn't staff/trainer business,
  // same rule that already makes gym revenue owner-only (migration 0025).
  // The read-only banner (BillingBanner) still tells everyone why writes
  // are paused, independent of whether they can see this menu item.
  { href: "/dashboard/billing", label: "Subscription", icon: SubscriptionIcon, roles: ["owner"] },
  // H-9's owner-facing screen: audit_log (migration 0042) is readable only
  // by an owner (audit_log_select_owner), same rule as everything else
  // above this line — hiding the link is presentation, RLS is the gate.
  { href: "/dashboard/audit-log", label: "Activity", icon: AuditLogIcon, roles: ["owner"] },
  { href: "/dashboard/settings", label: "Settings", icon: SettingsIcon },
];

/** The nav items a given role may see. Used by both navigation surfaces
 * (the md+ sidebar and the phone drawer) so they can never disagree about
 * what exists. */
export function navItemsForRole(role: string): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(role));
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
