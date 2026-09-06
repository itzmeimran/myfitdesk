-- ═══════════════════════════════════════════════════════════════════════════
-- Real, priced SaaS packages for MyFitDesk's own billing (migration 0028).
--
-- Two things this migration does:
--   1. Adds `features text[]` to platform_packages — short, factual bullet
--      points shown on the subscription page. Every string here is a
--      feature that is actually built and working in this app today (see
--      CLAUDE.md's "What's built" section) — no planned/aspirational copy.
--   2. Seeds the three real tiers at the prices the business picked: ₹449,
--      ₹649, ₹849. Unlike supabase/seed/platform-packages.example.sql
--      (still a placeholder for anyone who wants different numbers later),
--      these are real, decided prices, so — unlike that file — they belong
--      in a migration and ship with the app rather than waiting on a manual
--      paste into the SQL Editor.
--
-- The `features` list is deliberately IDENTICAL across all three tiers.
-- Every one of those capabilities (payments, reports, WhatsApp/SMS
-- reminders, multi-branch support, ...) is available to every gym on any
-- package today — nothing in this app's code gates a feature by tier.
-- Listing one as tier-exclusive when it is not enforced anywhere would be
-- false advertising, which this project's own rules explicitly forbid.
--
-- What genuinely differs between tiers, and is actually enforced (see
-- planLimitError in features/billing/limits.ts, added alongside this
-- migration): the branch/member/staff cap. max_branches/max_members/
-- max_staff have existed since 0028 but nothing ever read them outside the
-- billing page's own display — this migration is paired with the code
-- change that makes them real, which is what makes a higher tier's higher
-- cap a genuine reason to upgrade rather than a decorative number.
-- ═══════════════════════════════════════════════════════════════════════════

alter table platform_packages add column if not exists features text[] not null default '{}';

insert into platform_packages
  (code, name, description, price_minor, currency, billing_period, duration_days,
   max_branches, max_members, max_staff, features, status, sort_order)
values
  (
    'starter_monthly',
    'Starter',
    'For a single-location gym getting its operations online.',
    44900, 'INR', 'monthly', 30,
    1, 150, 3,
    array[
      'Member profiles with photos, search and soft-delete/restore',
      'Membership plans and renewals with automatic term tracking',
      'Cash, card, bank transfer, cheque and UPI payment recording',
      'Owner confirmation workflow for pending UPI payments',
      'Branded payment receipts — in-app, shareable and emailed',
      'Live dashboard and notifications (no page refresh needed)',
      'WhatsApp and SMS renewal reminders',
      'Financial reports with CSV and PDF export',
      'Role-based access for staff and trainers'
    ],
    'active', 1
  ),
  (
    'growth_monthly',
    'Growth',
    'For a gym running multiple branches with a growing team.',
    64900, 'INR', 'monthly', 30,
    3, 500, 8,
    array[
      'Member profiles with photos, search and soft-delete/restore',
      'Membership plans and renewals with automatic term tracking',
      'Cash, card, bank transfer, cheque and UPI payment recording',
      'Owner confirmation workflow for pending UPI payments',
      'Branded payment receipts — in-app, shareable and emailed',
      'Live dashboard and notifications (no page refresh needed)',
      'WhatsApp and SMS renewal reminders',
      'Financial reports with CSV and PDF export',
      'Role-based access for staff and trainers'
    ],
    'active', 2
  ),
  (
    'pro_monthly',
    'Pro',
    'For a multi-branch operation that has outgrown fixed limits.',
    84900, 'INR', 'monthly', 30,
    null, null, null,
    array[
      'Member profiles with photos, search and soft-delete/restore',
      'Membership plans and renewals with automatic term tracking',
      'Cash, card, bank transfer, cheque and UPI payment recording',
      'Owner confirmation workflow for pending UPI payments',
      'Branded payment receipts — in-app, shareable and emailed',
      'Live dashboard and notifications (no page refresh needed)',
      'WhatsApp and SMS renewal reminders',
      'Financial reports with CSV and PDF export',
      'Role-based access for staff and trainers'
    ],
    'active', 3
  )
-- Re-running this updates the existing rows rather than failing on `code`,
-- so it is also how a price or feature list changes later — see the
-- example seed file's own comment for why that matters for a gym mid-period.
on conflict (code) do update set
  name           = excluded.name,
  description    = excluded.description,
  price_minor    = excluded.price_minor,
  currency       = excluded.currency,
  billing_period = excluded.billing_period,
  duration_days  = excluded.duration_days,
  max_branches   = excluded.max_branches,
  max_members    = excluded.max_members,
  max_staff      = excluded.max_staff,
  features       = excluded.features,
  status         = excluded.status,
  sort_order     = excluded.sort_order;
