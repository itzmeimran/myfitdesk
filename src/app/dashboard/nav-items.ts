import {
  OverviewIcon,
  NotificationsIcon,
  MembersIcon,
  PaymentsIcon,
  PlansIcon,
  BranchesIcon,
  RolesIcon,
  ReportsIcon,
  SettingsIcon,
  MoreIcon,
  type IconType,
} from "@/core/ui/icons";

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
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: OverviewIcon },
  { href: "/dashboard/notifications", label: "Notifications", icon: NotificationsIcon },
  { href: "/dashboard/members", label: "Members", icon: MembersIcon },
  { href: "/dashboard/payments", label: "Payments", icon: PaymentsIcon },
  // Sits directly after Payments: it is the aggregate view of exactly the
  // data that screen lists one row at a time.
  { href: "/dashboard/reports", label: "Financial Reports", icon: ReportsIcon, roles: ["owner"] },
  { href: "/dashboard/plans", label: "Plans", icon: PlansIcon },
  { href: "/dashboard/branches", label: "Branches", icon: BranchesIcon },
  { href: "/dashboard/staff", label: "Roles", icon: RolesIcon },
  { href: "/dashboard/settings", label: "Settings", icon: SettingsIcon },
];

/** The nav items a given role may see. Used by both navigation surfaces
 * (the md+ sidebar and the phone drawer) so they can never disagree about
 * what exists. */
export function navItemsForRole(role: string): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(role));
}

// The bottom tab bar mirrors the design's 5-item mobile nav: the four most
// common screens plus a "More" tab (href: null) that opens the same side
// drawer as the header's hamburger button, rather than duplicating every
// NAV_ITEMS entry across two chrome elements.
export const BOTTOM_TABS: { href: string | null; label: string; icon: IconType }[] = [
  { href: "/dashboard", label: "Overview", icon: OverviewIcon },
  { href: "/dashboard/members", label: "Members", icon: MembersIcon },
  { href: "/dashboard/payments", label: "Pay", icon: PaymentsIcon },
  { href: "/dashboard/plans", label: "Plans", icon: PlansIcon },
  { href: null, label: "More", icon: MoreIcon },
];
