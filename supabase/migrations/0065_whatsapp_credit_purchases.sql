-- Real, paid WhatsApp credit purchases through MyFitDesk's own Razorpay
-- account (the same account and credentials platform billing already uses
-- — RAZORPAY_KEY_ID/_KEY_SECRET from env, see features/billing/server/
-- platform-gateway.ts). This is money in the same direction as platform
-- billing ("gym owner -> MyFitDesk"), which is why it reuses that account
-- and its webhook rather than standing up a third Razorpay integration.
--
-- Deliberately separate from whatsapp_credit_balances/_transactions/_rates
-- (migration 0062): those model the CREDIT side (a balance and a delta
-- ledger, driven by consume_whatsapp_credits/purchase_whatsapp_credits).
-- This models the MONEY side — a real rupee amount charged and verified
-- against Razorpay, mirroring platform_payments closely (same shape, same
-- owner-only RLS, same "only a server-verified write can settle it"
-- reasoning) but kept as its own table because a credit purchase must never
-- be confused with, or accidentally touch, organization_subscriptions.

-- ─────────────────────────────────────────────────────────────────────────
-- The two-package catalogue. Not org-scoped — every gym buys from the same
-- price list, same shape as platform_packages.
-- ─────────────────────────────────────────────────────────────────────────
create table public.whatsapp_credit_packages (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  credits integer not null check (credits > 0),
  price_minor bigint not null check (price_minor > 0),
  currency text not null default 'INR',
  status text not null default 'active' check (status in ('active', 'archived')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.whatsapp_credit_packages enable row level security;
alter table public.whatsapp_credit_packages force row level security;

-- A price list — readable by anyone signed in, same as platform_packages_select.
-- No write policy: MyFitDesk changes this with the service role.
create policy whatsapp_credit_packages_select on public.whatsapp_credit_packages
  for select to authenticated using (true);

insert into public.whatsapp_credit_packages (code, name, credits, price_minor, currency, sort_order) values
  ('wa_credits_5k', '5,000 credits', 5000, 100000, 'INR', 1),
  ('wa_credits_25k', '25,000 credits', 25000, 500000, 'INR', 2)
on conflict (code) do nothing;

-- ─────────────────────────────────────────────────────────────────────────
-- The money log — one row per checkout attempt. `credits`/`amount_minor`
-- are snapshotted from the package at checkout time so a later price change
-- never rewrites what was already sold (same reasoning platform_payments
-- doesn't re-read platform_packages.price_minor at settle time).
-- ─────────────────────────────────────────────────────────────────────────
create table public.whatsapp_credit_purchases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  package_id uuid references public.whatsapp_credit_packages(id) on delete set null,
  credits integer not null check (credits > 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'INR',
  status text not null default 'created' check (status in ('created', 'succeeded', 'failed')),
  provider text not null default 'razorpay' check (provider in ('razorpay')),
  provider_order_id text,
  provider_payment_id text,
  provider_metadata jsonb,
  initiated_by uuid references auth.users(id),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index whatsapp_credit_purchases_order_uq on public.whatsapp_credit_purchases (provider_order_id)
  where provider_order_id is not null;
create unique index whatsapp_credit_purchases_payment_uq on public.whatsapp_credit_purchases (provider_payment_id)
  where provider_payment_id is not null;
create index whatsapp_credit_purchases_org_idx on public.whatsapp_credit_purchases (organization_id, created_at desc);

alter table public.whatsapp_credit_purchases enable row level security;
alter table public.whatsapp_credit_purchases force row level security;

-- Owner-only, matching platform_payments_select — money, and staff have no
-- business seeing what the gym pays MyFitDesk. No insert/update/delete
-- policy for any client role: only the service-role checkout/verify action
-- (dashboard/settings/whatsapp/credit-actions.ts) and the billing webhook
-- ever write this table, exactly like platform_payments.
create policy whatsapp_credit_purchases_select on public.whatsapp_credit_purchases
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner(organization_id)
  );

-- Link the ledger row a settled purchase produces back to the real payment
-- that funded it, so a "Transactions" view can show the rupee amount beside
-- the credit delta rather than just the credit count.
alter table public.whatsapp_credit_transactions
  add column if not exists purchase_id uuid references public.whatsapp_credit_purchases(id) on delete set null;

-- Same idempotency shape as whatsapp_credit_transactions_consumption_uq: a
-- purchase can produce at most one 'purchase' ledger row.
create unique index if not exists whatsapp_credit_transactions_purchase_uq
  on public.whatsapp_credit_transactions (purchase_id)
  where reason = 'purchase' and purchase_id is not null;

-- ─────────────────────────────────────────────────────────────────────────
-- Settlement — "a verified Razorpay payment for WhatsApp credits landed":
-- flips the purchase to succeeded, credits the balance and writes the
-- linked ledger row, all inside one statement so a crash between the three
-- writes cannot happen (same "one Postgres function = the write AND the
-- ledger row" shape as sell_membership_write, migration 0056).
--
-- Idempotency is the status-guarded UPDATE running FIRST: only a purchase
-- this call actually moves out of 'created' gets credited, so calling this
-- twice for the same purchase — the checkout-verify action racing the
-- webhook, exactly like settlePlatformPayment/settleGatewayPayment — credits
-- the gym once.
--
-- service_role only. Unlike purchase_whatsapp_credits (a plain top-up an
-- owner could otherwise call directly with no money behind it — see the
-- revoke below), this function is only ever invoked after a Razorpay
-- signature verification AND a server-to-server re-read of the payment, so
-- no signed-in user's own token should be able to call it directly.
--
-- Gated on app.is_service_role() (migration 0063), NOT `session_user =
-- 'service_role'` — that check is exactly the one 0063's own header
-- documents as wrong: PostgREST connects as `authenticator` and SET ROLEs
-- to the JWT's role, which moves `current_user` but leaves `session_user`
-- as `authenticator` forever, so a real service-role call through the API
-- would always be refused. This was caught here by testing against a local
-- replica *connected as the real login role* rather than `SET ROLE
-- service_role` from postgres — the exact blind spot 0063's own comment
-- warns a local replica creates.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.settle_whatsapp_credit_purchase(
  p_purchase_id uuid,
  p_provider_payment_id text,
  p_provider_metadata jsonb
)
-- The fourth OUT column is named `org_id`, not `organization_id` — naming
-- it `organization_id` made plpgsql's implicit variable for it shadow the
-- real column of the same name inside `on conflict (organization_id)`
-- below, which Postgres then reports as an ambiguous reference. Caught by
-- actually calling this function against a local replica, not by reading
-- the SQL — `on conflict`'s column-name-only target list is exactly the
-- kind of bare identifier plpgsql rewrites against its own variables first.
returns table (outcome text, balance integer, credits integer, org_id uuid)
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_purchase public.whatsapp_credit_purchases%rowtype;
  v_balance integer;
begin
  if not app.is_service_role() then
    raise exception 'Only the payment verification service can settle a WhatsApp credit purchase.' using errcode = '42501';
  end if;

  update public.whatsapp_credit_purchases
    set status = 'succeeded',
        provider_payment_id = p_provider_payment_id,
        provider_metadata = p_provider_metadata,
        paid_at = now()
    where id = p_purchase_id and status = 'created'
    returning * into v_purchase;

  if v_purchase.id is null then
    -- Either genuinely unknown or already resolved — the caller re-reads
    -- the row to tell those two apart, same pattern settlePlatformPayment/
    -- settleGatewayPayment already use.
    return query select 'not_updated'::text, null::integer, null::integer, null::uuid;
    return;
  end if;

  insert into public.whatsapp_credit_balances (organization_id, balance, purchased_total)
    values (v_purchase.organization_id, v_purchase.credits, v_purchase.credits)
  on conflict (organization_id) do update
    set balance = whatsapp_credit_balances.balance + excluded.balance,
        purchased_total = whatsapp_credit_balances.purchased_total + excluded.purchased_total,
        updated_at = now()
  returning whatsapp_credit_balances.balance into v_balance;

  insert into public.whatsapp_credit_transactions
      (organization_id, delta, reason, purchase_id, balance_after, created_by)
    values (v_purchase.organization_id, v_purchase.credits, 'purchase', v_purchase.id, v_balance, v_purchase.initiated_by);

  return query select 'settled'::text, v_balance, v_purchase.credits, v_purchase.organization_id;
end;
$$;

revoke execute on function public.settle_whatsapp_credit_purchase(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.settle_whatsapp_credit_purchase(uuid, text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- Closing a real hole this pass would otherwise open: purchase_whatsapp_
-- credits (0062) was granted to `authenticated` for the manual, unpaid
-- "Add credits" top-up an owner could click in Settings. That UI is removed
-- by this pass in favour of the real, paid packages above — and leaving the
-- RPC callable by `authenticated` would let any owner mint themselves free
-- credits directly via PostgREST (`supabase.rpc('purchase_whatsapp_credits',
-- {p_amount: 999999})`), bypassing Razorpay entirely. Both revokes, per the
-- trap this project has hit before (0038/0040/0052/0056): revoking from
-- `public` alone is not enough, Supabase's default privileges grant `anon`/
-- `authenticated` their own direct grant on function creation. The function
-- itself is untouched — service_role (the credit-seeding path scripts/
-- test-whatsapp-queue.mjs still exercises) keeps working.
-- ─────────────────────────────────────────────────────────────────────────
revoke execute on function public.purchase_whatsapp_credits(uuid, integer) from public, anon, authenticated;
grant execute on function public.purchase_whatsapp_credits(uuid, integer) to service_role;
