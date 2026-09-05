-- ═══════════════════════════════════════════════════════════════════════════
-- MyFitDesk's SaaS package catalogue — YOUR product, YOUR prices.
--
-- Deliberately NOT part of migration 0028 and deliberately not run for you:
-- these are commercial decisions, and this project's rule is that no screen
-- ever shows a number nobody entered. The prices below are placeholders.
-- Set your real ones, then paste this into the Supabase SQL Editor.
--
-- Run it in the SQL Editor (service role), not from the app: platform_packages
-- has a select policy but no write policy, so the catalogue can only be
-- changed by you, never by a gym.
--
-- price_minor is in PAISE: ₹1,499 -> 149900. Razorpay's floor is 100 (₹1).
-- duration_days is what one purchase buys and is what actually extends a
-- subscription — billing_period is only the label shown next to the price,
-- so a "12 months for the price of 10" offer is duration_days 365 with a
-- yearly period and whatever price you like.
-- A null limit means unlimited.
-- ═══════════════════════════════════════════════════════════════════════════

insert into platform_packages
  (code, name, description, price_minor, currency, billing_period, duration_days,
   max_branches, max_members, max_staff, status, sort_order)
values
  ('starter_monthly', 'Starter',  'For a single gym finding its feet.',
   149900, 'INR', 'monthly',  30,    1,  200,    3, 'active', 1),

  ('pro_monthly',     'Pro',      'Multiple branches and a bigger team.',
   349900, 'INR', 'monthly',  30,    3,  1000,  10, 'active', 2),

  ('pro_yearly',      'Pro annual', 'Pro, billed yearly — two months free.',
   3499000, 'INR', 'yearly', 365,    3,  1000,  10, 'active', 3)

-- Re-running this updates the existing rows rather than failing on `code`,
-- so it doubles as the way to change a price later. Changing a price never
-- affects a gym mid-period: platform_payments records what was actually
-- charged, and the period it bought, at the time it was paid.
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
  status         = excluded.status,
  sort_order     = excluded.sort_order;

-- To stop offering a tier, archive it rather than deleting it — a gym may
-- still be on it, and platform_payments references it:
--   update platform_packages set status = 'archived' where code = 'starter_monthly';
