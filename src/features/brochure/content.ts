/**
 * Every word and figure the client-facing brochure prints, in one place.
 *
 * Copy lives here rather than inline in the section components so a
 * non-technical edit — a reworded benefit, a new feature, a phone number — is
 * a change to plain data, never to layout.
 *
 * Four rules this file follows, because the brochure goes to prospective
 * customers and cannot contradict the product:
 *
 *  1. **No prices.** Owner decision — the brochure names the tiers and what
 *     each suits, and invites the reader to ask. Nothing here quotes an
 *     amount, so a price change can never leave a printed brochure wrong.
 *  2. **No SMS / MSG91.** That integration is not being pursued; WhatsApp is
 *     the only member-messaging channel this brochure claims.
 *  3. **No invented performance claims.** The reference brochure this was
 *     modelled on leads with "10X faster renewals / 30% cost reduction /
 *     60% time saved". Nothing in this product measures any of that, so the
 *     stats strip below carries facts about the platform instead — each one
 *     checkable in the codebase.
 *  4. **Only capabilities that are actually built.** `PLAN_INCLUDES` is
 *     lifted from the `features` array seeded onto every package in
 *     `supabase/migrations/0031_platform_packages_features_and_seed.sql`
 *     (minus its SMS mention, per rule 2), the tier names and descriptions
 *     are that migration's own, and the 14-day trial is the interval the
 *     `organizations` insert trigger actually grants
 *     (`supabase/migrations/0028_platform_billing.sql`).
 */

import type { IconType } from "@/core/ui/icons";
import {
  BranchesIcon,
  CashIcon,
  InventoryIcon,
  LeadsIcon,
  MembersIcon,
  NotificationsIcon,
  PaymentsIcon,
  PlansIcon,
  ReceiptIcon,
  ReportsIcon,
  RolesIcon,
  WhatsAppIcon,
} from "@/core/ui/icons";

export const BRAND = {
  name: "MyFitDesk",
  website: "myfitdesk.app",
  descriptor: "Gym management software",
  /** Split two-tone across lines, the way the hero renders it. */
  heroLead: "Everything Your Gym Needs.",
  heroRest: "In One Place.",
  heroSupport:
    "Manage members, payments, plans, staff, branches, communication and finances from one simple platform.",
  trial: "14-day free trial",
} as const;

/**
 * Rendered only when non-empty, so an unfilled slot never prints as a blank
 * label. Email is intentionally blank until a real inbox exists — a brochure
 * that invites a reply to an address nobody reads is worse than one that
 * gives a phone number alone.
 */
export const CONTACT: { phone: string; email: string } = {
  phone: "+91 70138 59797",
  email: "",
};

// ── Stats strip ───────────────────────────────────────────────────────────

export type Stat = { figure: string; label: string };

/** Facts, not performance claims — see rule 3 above. */
export const STATS: readonly Stat[] = [
  { figure: "12", label: "Modules included" },
  { figure: "3", label: "Access levels" },
  { figure: "14", label: "Day free trial" },
  { figure: "100%", label: "Web based" },
] as const;

/**
 * The positioning sentence. `pill` segments render as highlighted chips, the
 * way the reference brochure emphasises its key phrases mid-sentence.
 */
export const POSITIONING: readonly { text: string; pill?: boolean }[] = [
  { text: "MyFitDesk is a complete gym management platform that brings" },
  { text: "Members", pill: true },
  { text: "Payments", pill: true },
  { text: "and", pill: false },
  { text: "Finances", pill: true },
  { text: "into one place — so you spend less time on paperwork and more time growing your gym." },
] as const;

// ── Problems ──────────────────────────────────────────────────────────────

export const PROBLEMS: readonly string[] = [
  "Member records scattered across notebooks and spreadsheets",
  "Payments that are hard to track and easy to lose",
  "Renewals missed because nobody spotted them in time",
  "Staff and trainers with no clear access boundaries",
  "Multiple branches managed as separate businesses",
  "No single, current view of the gym's finances",
  "Reminders and updates sent to members by hand",
  "Expenses and stock tracked outside the business entirely",
] as const;

// ── Features ──────────────────────────────────────────────────────────────

export type Feature = {
  icon: IconType;
  title: string;
  body: string;
};

/**
 * All twelve, in one flat list — the zig-zag path renders them in order,
 * alternating sides. Ordered so the two a gym owner cares about first
 * (members, payments) lead.
 */
export const FEATURES: readonly Feature[] = [
  {
    icon: MembersIcon,
    title: "Member Management",
    body: "Member profiles, photos, membership status, renewals and full payment history in one record.",
  },
  {
    icon: PaymentsIcon,
    title: "Payments & Renewals",
    body: "Record cash, card, bank transfer, cheque and UPI payments, and keep every membership's validity current.",
  },
  {
    icon: PlansIcon,
    title: "Plans & Memberships",
    body: "Create the plans you actually sell, and see at a glance how many members are on each one.",
  },
  {
    icon: ReceiptIcon,
    title: "Digital Receipts",
    body: "Send members a professional, branded receipt in the app, over WhatsApp or by email.",
  },
  {
    icon: RolesIcon,
    title: "Staff & Trainer Management",
    body: "Give staff and trainers their own logins, with access limited to what their role needs.",
  },
  {
    icon: BranchesIcon,
    title: "Multi-Branch Management",
    body: "Run every location from one account, and switch between branches without losing context.",
  },
  {
    icon: ReportsIcon,
    title: "Dashboard & Analytics",
    body: "Your gym's important numbers on one screen, updating live as your team works.",
  },
  {
    icon: NotificationsIcon,
    title: "Notifications",
    body: "Stay on top of expiring memberships and payments waiting on your confirmation.",
  },
  {
    icon: WhatsAppIcon,
    title: "WhatsApp Communication",
    body: "Send renewal reminders and updates to members on the channel they already use.",
  },
  {
    // A banknote rather than the app's own dollar-sign expenses glyph: this is
    // read by Indian gym owners and the figures beside it are rupees, so a
    // currency-neutral mark is the right one here.
    icon: CashIcon,
    title: "Financial Management",
    body: "Track income and expenses side by side and see how the gym is really performing.",
  },
  {
    icon: InventoryIcon,
    title: "Inventory Management",
    body: "Track supplements and merchandise — purchase price, quantity in stock and what has sold.",
  },
  {
    icon: LeadsIcon,
    title: "Leads Management",
    body: "Keep prospective members and their follow-ups in the system instead of on a notepad.",
  },
] as const;

export const FEATURE_COUNT = FEATURES.length;

// ── Benefits ──────────────────────────────────────────────────────────────

export type Benefit = { title: string; body: string };

export const BENEFITS: readonly Benefit[] = [
  {
    title: "Save Time",
    body: "Stop re-entering the same information in three places. Record it once and find it instantly.",
  },
  {
    title: "Never Miss Renewals",
    body: "See who is active, who is expiring and who has lapsed — before the member walks away.",
  },
  {
    title: "Know Your Numbers",
    body: "Collections, expenses, stock and profitability, without waiting for month-end to find out.",
  },
  {
    title: "Manage Multiple Branches",
    body: "Every location in one account, with each branch's members and takings kept properly separate.",
  },
  {
    title: "Keep Members Connected",
    body: "Reminders, receipts and updates reach members on WhatsApp, without anyone typing them out.",
  },
  {
    title: "Grow With Confidence",
    body: "Clear visibility into how the gym is running, so decisions are based on facts, not guesswork.",
  },
] as const;

// ── Devices ───────────────────────────────────────────────────────────────

/** The floating chips over the device mockups. Every one is a shipped capability. */
export const DEVICE_PILLS: readonly string[] = [
  "Multi-Branch Support",
  "Role-Based Access",
  "GST-Ready Invoicing",
  "Live Updates",
] as const;

// ── Plans ─────────────────────────────────────────────────────────────────

export type Plan = {
  name: string;
  suits: string;
  detail: string;
  featured?: boolean;
};

export const PLANS: readonly Plan[] = [
  {
    name: "Starter",
    suits: "A single-location gym getting its operations online.",
    detail: "One branch, a small front-desk team, and everything you need to run day to day.",
  },
  {
    name: "Growth",
    suits: "A gym running multiple branches with a growing team.",
    detail: "Several branches, a larger member base and more staff and trainer logins.",
    featured: true,
  },
  {
    name: "Pro",
    suits: "A multi-branch operation that has outgrown fixed limits.",
    detail: "No caps on branches, members or team size — the platform stays out of your way.",
  },
] as const;

/**
 * From migration 0031's per-package `features` array — deliberately identical
 * across all three tiers, because nothing in the product gates a capability by
 * plan. Its SMS mention is dropped here per rule 2.
 */
export const PLAN_INCLUDES: readonly string[] = [
  "Member profiles with photos, search and restore",
  "Membership plans and renewals with automatic term tracking",
  "Cash, card, bank transfer, cheque and UPI payment recording",
  "Owner confirmation for pending UPI payments",
  "Branded payment receipts — in-app, shareable and emailed",
  "Live dashboard and notifications, with no page refresh",
  "WhatsApp renewal reminders",
  "Financial reports with CSV and PDF export",
  "Role-based access for staff and trainers",
] as const;

export const PLAN_NOTE =
  "Not sure which one fits? Tell us how many branches and members you run, and we will point you to the right plan.";

// ── Close ─────────────────────────────────────────────────────────────────

export const CLOSING = {
  lead: "One Platform To",
  rest: "Run Your Entire Gym",
  body: "From memberships to payments, and stock to reports —",
  emphasis: "everything in one place.",
  /**
   * The reference brochure closes with Play Store and App Store badges.
   * MyFitDesk is a web application — there is no published store listing — so
   * this says the true equivalent instead of showing a badge that leads
   * nowhere.
   */
  access: "Open it in any browser, on a phone at the front desk or a laptop in the office. Nothing to install.",
} as const;

export const CTA = {
  banner: "Start Running Your Gym Smarter With",
  heading: "Ready to Run Your Gym Smarter?",
  body: "Take control of your members, payments, staff and finances — all from one platform.",
  action: "Get Started with MyFitDesk",
  steps: [
    { title: "Create your account", body: "Sign up with your gym's name and your email address." },
    { title: "Add your plans and members", body: "Set up the memberships you sell, then bring your members in." },
    { title: "Start collecting", body: "Record payments, send receipts and watch the dashboard fill in." },
  ],
} as const;
