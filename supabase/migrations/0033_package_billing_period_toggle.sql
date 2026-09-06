-- ═══════════════════════════════════════════════════════════════════════════
-- Adds a yearly variant of each of the three real tiers (migration 0031's
-- starter_monthly/growth_monthly/pro_monthly), so the Subscription screen
-- can offer a Monthly/Yearly toggle across all three tiers instead of a
-- single standalone "Pro annual" card (a leftover from
-- supabase/seed/platform-packages.example.sql's old 3-tier example, which
-- some environments ran directly and which this migration supersedes for
-- the `pro_yearly` code specifically).
--
-- Pricing: 10x the monthly price — "2 months free" for paying yearly, same
-- discount shape as the old example file's pro_yearly comment. Same
-- name/description/limits/features as the tier's monthly row; only price,
-- billing_period and duration_days differ. Re-running this (like 0031)
-- updates existing rows rather than duplicating them, so this is also how
-- the yearly discount changes later.
-- ═══════════════════════════════════════════════════════════════════════════

insert into platform_packages
  (code, name, description, price_minor, currency, billing_period, duration_days,
   max_branches, max_members, max_staff, features, status, sort_order)
values
  (
    'starter_yearly',
    'Starter',
    'For a single-location gym getting its operations online.',
    449000, 'INR', 'yearly', 365,
    1, 300, 3,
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
    'growth_yearly',
    'Growth',
    'For a gym running multiple branches with a growing team.',
    649000, 'INR', 'yearly', 365,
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
    'pro_yearly',
    'Pro',
    'For a multi-branch operation that has outgrown fixed limits.',
    849000, 'INR', 'yearly', 365,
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
-- `pro_yearly` may already exist (e.g. from the old example seed at a
-- different price/name) — on conflict, this overwrites it with the tier's
-- real name and the same 10x-monthly discount formula as the other two.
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
