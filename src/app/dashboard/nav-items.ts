// Plain data, deliberately NOT in a "use client" file. dashboard-nav.tsx (a
// Client Component) and layout.tsx (a Server Component, for its Suspense
// fallback) both need this array as real data — importing a non-component
// value export from a "use client" module into a Server Component doesn't
// give you the array back, it gives you a client reference, which breaks
// `.map()` at runtime with no type error (found by browser-testing, not
// tsc/eslint/build, which are all silent about it).
export const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/members", label: "Members" },
  { href: "/dashboard/payments", label: "Payments" },
  { href: "/dashboard/plans", label: "Plans" },
  { href: "/dashboard/branches", label: "Branches" },
  { href: "/dashboard/staff", label: "Staff" },
  { href: "/dashboard/settings", label: "Settings" },
];
