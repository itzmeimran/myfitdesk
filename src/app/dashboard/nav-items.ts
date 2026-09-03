// Plain data, deliberately NOT in a "use client" file. dashboard-chrome.tsx (a
// Client Component) and layout.tsx (a Server Component, for its Suspense
// fallback) both need this array as real data — importing a non-component
// value export from a "use client" module into a Server Component doesn't
// give you the array back, it gives you a client reference, which breaks
// `.map()` at runtime with no type error (found by browser-testing, not
// tsc/eslint/build, which are all silent about it).
export const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", glyph: "◫" },
  { href: "/dashboard/notifications", label: "Notifications", glyph: "◉" },
  { href: "/dashboard/members", label: "Members", glyph: "▤" },
  { href: "/dashboard/payments", label: "Payments", glyph: "₹" },
  { href: "/dashboard/plans", label: "Plans", glyph: "▥" },
  { href: "/dashboard/branches", label: "Branches", glyph: "⌂" },
  { href: "/dashboard/staff", label: "Roles", glyph: "◈" },
  { href: "/dashboard/settings", label: "Settings", glyph: "⚙" },
];

// The bottom tab bar mirrors the design's 5-item mobile nav: the four most
// common screens plus a "More" tab (href: null) that opens the same side
// drawer as the header's hamburger button, rather than duplicating every
// NAV_ITEMS entry across two chrome elements.
export const BOTTOM_TABS = [
  { href: "/dashboard", label: "Overview", glyph: "◫" },
  { href: "/dashboard/members", label: "Members", glyph: "▤" },
  { href: "/dashboard/payments", label: "Pay", glyph: "₹" },
  { href: "/dashboard/plans", label: "Plans", glyph: "▥" },
  { href: null, label: "More", glyph: "≡" },
];
