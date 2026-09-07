-- Payment → membership consistency.
--
-- Two gaps this closes, both of which made "a member pays to renew" either
-- impossible or wrong before now:
--
-- 1. Recording a payment never touched the membership at all. The only way
--    to add a term was the sell/change-plan flow, which starts "today" and
--    therefore CANCELLED whatever was left of a live term. A member renewing
--    on the 7th of a month that runs to the 30th silently lost 23 paid days.
--    Renewal now creates a *new* term chained onto the end of the current
--    one — but a term must only ever appear once the money is actually
--    confirmed, and a UPI payment lands as `pending_confirmation`, resolved
--    minutes or hours later by an owner (or by a gateway webhook).
--
--    So a pending payment now carries the membership it is buying as an
--    *intent* on the payment row, and the term is materialised at the moment
--    the payment succeeds — never before. A rejected payment materialises
--    nothing, which is the whole point: a failed payment must not extend a
--    membership. Every column is null for the (majority) case of a payment
--    that succeeds immediately or buys no membership at all.
--
--    `renewal_end_date` is deliberately absent — it is always
--    start_date + duration_days - 1 (addDaysToIsoDate's inclusive-of-start
--    convention, matching member_subscriptions), so storing it would be a
--    second source of truth for one fact.
--
-- 2. Since migration 0025 a staff member can only read payments they
--    recorded themselves, so no client-side sum can answer "how much of this
--    membership has actually been paid for?" — the answer would silently
--    exclude a colleague's collections and present a fraction as the whole.
--    `subscription_paid_minor` answers it as a single aggregate for one
--    subscription the caller can already see, in the same shape and with the
--    same org/branch scoping as `recent_duplicate_payment_exists` (0041).

alter table public.payments
  add column renewal_plan_id uuid,
  add column renewal_plan_name text,
  add column renewal_duration_days integer,
  add column renewal_start_date date,
  add column renewal_price_minor bigint;

-- All-or-nothing: an intent is only meaningful with every field it needs to
-- build a term. A plan id stays optional (a fully custom membership has none).
alter table public.payments add constraint payments_renewal_intent_complete check (
  (renewal_plan_name is null
    and renewal_duration_days is null
    and renewal_start_date is null
    and renewal_price_minor is null
    and renewal_plan_id is null)
  or (renewal_plan_name is not null
    and renewal_duration_days is not null and renewal_duration_days > 0
    and renewal_start_date is not null
    and renewal_price_minor is not null and renewal_price_minor >= 0)
);

-- A payment that already points at a term cannot also be waiting to create
-- one — that would double-count the membership on confirmation.
alter table public.payments add constraint payments_renewal_intent_unmaterialised check (
  renewal_plan_name is null or subscription_id is null
);

comment on column public.payments.renewal_plan_name is
  'Set only while a pending payment is still waiting to buy a membership. Cleared (and subscription_id set) when the payment succeeds and the term is created.';

create or replace function public.subscription_paid_minor(p_subscription_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(p.amount_minor), 0)::bigint
  from payments p
  where p.subscription_id = p_subscription_id
    and p.organization_id = any (app.current_user_org_ids())
    and p.branch_id = any (app.current_user_branch_ids())
    and p.status = 'succeeded';
$$;

-- Both revokes, per the lesson recorded in 0038/0040/0041.
revoke execute on function public.subscription_paid_minor(uuid) from public, anon;
grant execute on function public.subscription_paid_minor(uuid) to authenticated, service_role;
