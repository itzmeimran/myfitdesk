-- Audit finding M-2 (medium): rejecting a pending payment
-- (cancelPendingPayment) wrote the rejecting owner into confirmed_by/
-- confirmed_at — the same columns a *successful* confirmation uses. Nothing
-- in the app currently reads those columns for display (the "Collected by"
-- receipt line comes from recorded_by, not confirmed_by), so this was never
-- shown to a member — but it corrupts the record itself: a report or a
-- future screen built on "confirmed_by is who confirmed this payment" would
-- read a rejected payment as confirmed by whoever rejected it, and
-- audit_log's own `after` snapshot (migration 0042) permanently preserves
-- that wrong value for every rejection already recorded this way.
--
-- Same shape as refunded_by/refunded_at (migration 0023) — a dedicated pair
-- for this one status transition, not a reused column.
alter table public.payments
  add column if not exists rejected_at timestamptz,
  add column if not exists rejected_by uuid references auth.users(id);

-- payments_money_is_immutable (0042) only guards the financial columns
-- (amount/currency/method/paid_at/member/branch/org) and already permits
-- confirmed_by/at, refunded_by/at, status and provider* to change on an
-- existing row — rejected_by/at fall under that same "settlement metadata"
-- category, so no change to that trigger is needed.
