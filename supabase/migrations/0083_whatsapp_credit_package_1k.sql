-- Adds a third, cheaper WhatsApp credit package: ₹399 for 1,000 credits,
-- sitting below the existing ₹1,000/5,000-credit and ₹5,000/25,000-credit
-- packages from migration 0065 as a lower-commitment entry point.
--
-- Also re-seeds the two 0065 packages: a direct check against the live
-- project (2026-09-24) found `whatsapp_credit_packages` has ZERO rows —
-- the checkout screen currently has nothing to sell at all, despite 0065's
-- own migration file containing the insert. Whatever happened to those rows
-- (never applied, or removed later), the fix is the same either way: insert
-- what should be there, idempotently, `on conflict (code) do nothing` so a
-- deployment where they DO already exist is untouched.
--
-- sort_order: the new 1k package sorts first (0) as the cheapest/smallest
-- option, ahead of the existing 5k (1) and 25k (2) packages —
-- listWhatsAppCreditPackages (features/whatsapp/credits.ts) already orders
-- by this column, so no code change is needed for it to appear correctly.

insert into public.whatsapp_credit_packages (code, name, credits, price_minor, currency, sort_order) values
  ('wa_credits_1k', '1,000 credits', 1000, 39900, 'INR', 0),
  ('wa_credits_5k', '5,000 credits', 5000, 100000, 'INR', 1),
  ('wa_credits_25k', '25,000 credits', 25000, 500000, 'INR', 2)
on conflict (code) do nothing;
