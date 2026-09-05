-- ═══════════════════════════════════════════════════════════════════════════
-- Platform billing: a gym OWNER pays MyFitDesk for a SaaS package.
--
-- This is the opposite direction of money from everything else in this
-- schema, and the distinction is load-bearing:
--
--   payments / member_subscriptions  member -> gym, through the GYM'S OWN
--                                    Razorpay account (migration 0009).
--                                    Tenant data. Feeds the gym's revenue
--                                    reports and its own invoice sequence.
--
--   platform_payments (this file)    gym owner -> MyFitDesk, through
--                                    MYFITDESK'S OWN Razorpay account.
--                                    Platform data. Must never appear in a
--                                    gym's takings, and never consume a
--                                    number from document_sequences.
--
-- Keeping these in separate tables is what makes that guarantee structural
-- rather than something every future query has to remember to filter for.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─────────────────────────────────────────────────────────────────────────
-- The package catalogue. MyFitDesk's own product list, identical for every
-- gym — not tenant data, so it is deliberately NOT organization-scoped.
-- Flat tier per gym (owner decision): a package is a price plus a set of
-- limits, and every gym on that tier sees the same thing.
-- ─────────────────────────────────────────────────────────────────────────
create table platform_packages (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,              -- stable machine name, e.g. 'starter_monthly'
  name text not null,                     -- shown to the owner, e.g. 'Starter'
  description text,
  price_minor bigint not null check (price_minor >= 0),
  currency text not null default 'INR',
  billing_period text not null check (billing_period in ('monthly', 'yearly')),
  -- What one purchase buys. Kept explicit rather than derived from
  -- billing_period so a "3 months for the price of 2" offer is just a row.
  duration_days integer not null check (duration_days > 0),
  -- null = unlimited. Enforced in the app, not by constraints here, since
  -- the limit belongs to the *current* package and packages change.
  max_branches integer,
  max_members integer,
  max_staff integer,
  status text not null default 'active' check (status in ('active', 'archived')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on platform_packages
  for each row execute function app.set_updated_at();

alter table platform_packages enable row level security;
alter table platform_packages force row level security;

-- Readable by anyone signed in — it is a price list, and an owner has to
-- see it to buy. Archived tiers stay readable so a subscription still on
-- one can show its name. No write policy at all: the catalogue is changed
-- by MyFitDesk with the service role, never from the app.
create policy platform_packages_select on platform_packages for select to authenticated
  using (true);

-- ─────────────────────────────────────────────────────────────────────────
-- One row per organization: what that gym is currently entitled to.
--
-- IMPORTANT — access is DERIVED from the dates, never read off `status`.
-- `status` records intent (is this a trial? has the owner cancelled?);
-- whether the gym can write today is computed from current_period_end +
-- grace_days at read time. This app has already been bitten once by a
-- stored status drifting from the truth it was supposed to summarise
-- (see CLAUDE.md, P0.1 membership counts) — the same mistake is not worth
-- repeating for the flag that decides whether a gym can operate.
-- ─────────────────────────────────────────────────────────────────────────
create table organization_subscriptions (
  organization_id uuid primary key references organizations(id) on delete cascade,
  -- null for a grandfathered or trialing gym that has not bought a package yet.
  package_id uuid references platform_packages(id) on delete restrict,
  status text not null default 'trialing' check (status in ('trialing', 'active', 'cancelled')),
  current_period_start timestamptz,
  current_period_end timestamptz not null,
  -- Days of continued full access after expiry before the gym goes
  -- read-only (owner decision: grace, then read-only — never a hard
  -- lockout, so an owner is never unable to run the floor mid-day).
  grace_days integer not null default 7 check (grace_days >= 0),
  -- Reserved for the auto-debit phase (Razorpay Subscriptions / UPI
  -- Autopay). Present now so switching a gym to auto-renew later is a row
  -- update, not a migration of live billing data.
  auto_renew boolean not null default false,
  provider_subscription_id text,
  provider_mandate_id text,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on organization_subscriptions
  for each row execute function app.set_updated_at();

alter table organization_subscriptions enable row level security;
alter table organization_subscriptions force row level security;

-- Read-only to the gym, and deliberately readable by staff/trainers too:
-- the read-only banner has to render for whoever is signed in, not just an
-- owner. There is NO insert/update/delete policy — a gym extending its own
-- current_period_end by calling PostgREST directly is exactly the attack
-- this table exists to prevent. Only the service role (the billing webhook)
-- ever writes here.
create policy organization_subscriptions_select on organization_subscriptions for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));

-- ─────────────────────────────────────────────────────────────────────────
-- Money the gym owner has paid MyFitDesk. Mirrors the shape of `payments`
-- (0009's provider columns) so the same verified checkout code settles it,
-- but it is a separate table for the reason at the top of this file.
-- ─────────────────────────────────────────────────────────────────────────
create table platform_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  package_id uuid references platform_packages(id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'INR',
  status text not null default 'created' check (status in ('created', 'succeeded', 'failed', 'refunded')),
  provider text not null default 'razorpay' check (provider in ('razorpay')),
  provider_order_id text,
  provider_payment_id text,
  provider_metadata jsonb,
  invoice_number text,
  -- What this payment bought. Written at settle time from the package, so a
  -- later price or duration change never rewrites history.
  period_start timestamptz,
  period_end timestamptz,
  initiated_by uuid references auth.users(id),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

-- Same partial-unique shape as payments' provider indexes (0009/0027).
create unique index platform_payments_order_uq on platform_payments (provider_order_id)
  where provider_order_id is not null;
create unique index platform_payments_payment_uq on platform_payments (provider_payment_id)
  where provider_payment_id is not null;
create unique index platform_payments_invoice_uq on platform_payments (invoice_number)
  where invoice_number is not null;
create index platform_payments_org_idx on platform_payments (organization_id, created_at desc);

alter table platform_payments enable row level security;
alter table platform_payments force row level security;

-- Owner-only, matching this app's existing rule that financial reporting is
-- owner-only (migration 0025). Staff have no business seeing what the gym
-- pays MyFitDesk. No write policy — the webhook writes these.
create policy platform_payments_select on platform_payments for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner(organization_id)
  );

-- ─────────────────────────────────────────────────────────────────────────
-- MyFitDesk's own invoice numbering — completely separate from
-- document_sequences (0009), which is per gym branch. A gym's invoice book
-- must not be advanced by MyFitDesk billing it.
-- ─────────────────────────────────────────────────────────────────────────
create table platform_document_sequences (
  doc_type text primary key,
  prefix text not null,
  next_value bigint not null default 1,
  padding smallint not null default 5
);

alter table platform_document_sequences enable row level security;
alter table platform_document_sequences force row level security;
-- No policies at all: service-role only, same shape as
-- payment_provider_events (0009) and query_perf_events (0026).

create or replace function public.next_platform_invoice_number() returns text
language plpgsql as $$
declare
  v_value bigint;
  v_padding smallint;
begin
  insert into platform_document_sequences (doc_type, prefix, next_value)
  values ('platform_invoice', 'MFD', 1)
  on conflict (doc_type)
  do update set next_value = platform_document_sequences.next_value + 1
  returning next_value, padding into v_value, v_padding;

  return 'MFD-' || to_char(now(), 'YYYY') || '-' || lpad(v_value::text, v_padding, '0');
end;
$$;

revoke all on function public.next_platform_invoice_number() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────
-- Every organization must have a subscription row, or the access check has
-- nothing to read and a gym silently falls into "expired".
-- ─────────────────────────────────────────────────────────────────────────

-- SECURITY DEFINER because organization_subscriptions has no insert policy
-- (see above) — the trigger has to be able to write a row that no
-- authenticated user could write themselves. A trigger on `organizations`
-- rather than inside complete_gym_signup() so that EVERY creation path is
-- covered: self-service signup, the seed script, and anything added later.
create or replace function app.create_default_subscription() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  insert into organization_subscriptions (organization_id, status, current_period_start, current_period_end)
  values (new.id, 'trialing', now(), now() + interval '14 days')
  on conflict (organization_id) do nothing;
  return new;
end;
$$;

create trigger create_default_subscription after insert on organizations
  for each row execute function app.create_default_subscription();

-- Backfill. Every gym that already exists predates billing entirely, so it
-- is grandfathered with a year of access rather than dropped into a trial
-- that would expire under it. `package_id` stays null: they are on no
-- package, which the billing screen shows as "no package selected" rather
-- than inventing one they never bought.
insert into organization_subscriptions (organization_id, status, current_period_start, current_period_end)
select id, 'active', now(), now() + interval '365 days'
from organizations
on conflict (organization_id) do nothing;
