import {
  OverviewIcon,
  NotificationsIcon,
  MembersIcon,
  PaymentsIcon,
  PlansIcon,
  BranchesIcon,
  RolesIcon,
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
export type NavItem = { href: string; label: string; icon: IconType };

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: OverviewIcon },
  { href: "/dashboard/notifications", label: "Notifications", icon: NotificationsIcon },
  { href: "/dashboard/members", label: "Members", icon: MembersIcon },
  { href: "/dashboard/payments", label: "Payments", icon: PaymentsIcon },
  { href: "/dashboard/plans", label: "Plans", icon: PlansIcon },
  { href: "/dashboard/branches", label: "Branches", icon: BranchesIcon },
  { href: "/dashboard/staff", label: "Roles", icon: RolesIcon },
  { href: "/dashboard/settings", label: "Settings", icon: SettingsIcon },
];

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
