-- Real refund support — the concrete, safely-scoped piece of the "no
-- dues/refund concept" gap: a succeeded payment can be marked refunded,
-- for accounting/reporting accuracy. Deliberately scoped to just the
-- payment record itself — it does not touch the membership term that
-- payment was for (cancelling/adjusting that is a separate decision an
-- owner makes explicitly via the existing sell/cancel flows), and it does
-- not model partial refunds, installments, or a broader "amount owed"
-- ledger — those need an actual data-model decision, not a guess baked
-- into a migration.
alter table public.payments
  add column refunded_at timestamptz,
  add column refunded_by uuid references auth.users(id);

alter table public.payments drop constraint payments_status_check;
alter table public.payments add constraint payments_status_check
  check (status in ('pending_confirmation', 'succeeded', 'cancelled', 'refunded'));
