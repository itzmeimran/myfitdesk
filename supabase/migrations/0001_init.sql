-- FitDesk — initial schema.
-- Scope: exactly what the owner dashboard MVP needs. No roles/permissions
-- tables, no audit log, no notifications yet — those land when those
-- features are built (see plan.md). Tenancy rules are NOT trimmed: every
-- tenant table carries organization_id, every parent FK is composite on
-- (parent_id, organization_id), and RLS is enabled + forced from this first
-- migration. That part is cheap to do right now and expensive to retrofit.

create extension if not exists pgcrypto;
create extension if not exists citext;
create extension if not exists btree_gist;

create schema if not exists app;
revoke all on schema app from anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────
-- updated_at trigger, reused by every table below
-- ─────────────────────────────────────────────────────────────────────────
create or replace function app.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ─────────────────────────────────────────────────────────────────────────
-- Tenancy: organizations → gyms → branches
-- ─────────────────────────────────────────────────────────────────────────
create table organizations (
  id uuid primary key default gen_random_uuid(),
  slug citext not null unique,
  name text not null,
  default_currency char(3) not null default 'INR',
  default_timezone text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on organizations
  for each row execute function app.set_updated_at();

create table gyms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  slug citext not null,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug),
  unique (id, organization_id)
);
create trigger set_updated_at before update on gyms
  for each row execute function app.set_updated_at();

create table branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  gym_id uuid not null,
  name text not null,
  timezone text not null default 'Asia/Kolkata',
  currency char(3) not null default 'INR',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (gym_id, organization_id) references gyms (id, organization_id) on delete restrict,
  unique (id, organization_id)
);
create trigger set_updated_at before update on branches
  for each row execute function app.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────
-- Staff — just enough RBAC for "owner" and "staff". No permission-override
-- table yet: with one role that matters (owner), it would be unused
-- machinery. Add staff_permission_overrides when the second role needs it.
-- ─────────────────────────────────────────────────────────────────────────
create table staff_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  branch_id uuid,                 -- null = organization-wide (owners)
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  unique (user_id, organization_id)
);

-- ─────────────────────────────────────────────────────────────────────────
-- Members
-- ─────────────────────────────────────────────────────────────────────────
create table members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  first_name text not null,
  last_name text,
  phone_e164 text,
  email citext,
  status text not null default 'active' check (status in ('active', 'inactive', 'left')),
  joined_on date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  unique (id, organization_id)
);
create unique index members_org_phone_uq on members (organization_id, phone_e164)
  where deleted_at is null and phone_e164 is not null;
create index members_branch_status_idx on members (organization_id, branch_id, status)
  where deleted_at is null;
create trigger set_updated_at before update on members
  for each row execute function app.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────
-- Plans (catalogue) and subscriptions (contracts) — kept separate on purpose:
-- editing a plan must never change a member's existing agreed price.
-- ─────────────────────────────────────────────────────────────────────────
create table membership_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  gym_id uuid not null,
  name text not null,
  duration_days integer not null check (duration_days > 0),
  list_price_minor bigint not null check (list_price_minor >= 0),
  currency char(3) not null default 'INR',
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (gym_id, organization_id) references gyms (id, organization_id) on delete restrict,
  unique (id, organization_id)
);
create trigger set_updated_at before update on membership_plans
  for each row execute function app.set_updated_at();

create table member_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  member_id uuid not null,
  branch_id uuid not null,
  plan_id uuid,                              -- nullable: a fully custom membership
  plan_name_snapshot text not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'active'
    check (status in ('active', 'frozen', 'expired', 'cancelled')),
  agreed_price_minor bigint not null check (agreed_price_minor >= 0),
  list_price_minor bigint not null,
  currency char(3) not null default 'INR',
  price_override_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (member_id, organization_id) references members (id, organization_id) on delete restrict,
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict,
  unique (id, organization_id),
  constraint price_override_needs_reason check (
    agreed_price_minor = list_price_minor or price_override_reason is not null
  )
);
-- No two overlapping active/frozen subscriptions for the same member.
alter table member_subscriptions add constraint no_overlapping_terms
  exclude using gist (
    member_id with =,
    daterange(start_date, end_date, '[]') with &&
  ) where (status in ('active', 'frozen') and deleted_at is null);
create index ms_expiry_idx on member_subscriptions (organization_id, end_date)
  where status = 'active';
create trigger set_updated_at before update on member_subscriptions
  for each row execute function app.set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────
-- Payments — offline recording, UPI gets manual confirmation (plan.md §12.2).
-- ─────────────────────────────────────────────────────────────────────────
create table payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  member_id uuid not null,
  subscription_id uuid,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null default 'INR',
  method text not null check (method in ('cash', 'upi', 'card', 'bank_transfer', 'cheque')),
  status text not null default 'succeeded'
    check (status in ('pending_confirmation', 'succeeded', 'cancelled')),
  reference text,
  paid_at timestamptz not null default now(),
  recorded_by uuid references auth.users(id),
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (member_id, organization_id) references members (id, organization_id) on delete restrict,
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict
);
create index payments_branch_date_idx on payments (organization_id, branch_id, paid_at desc);
create index payments_pending_idx on payments (organization_id, branch_id)
  where status = 'pending_confirmation';

-- ─────────────────────────────────────────────────────────────────────────
-- RLS predicates (schema `app`, not exposed to PostgREST)
-- ─────────────────────────────────────────────────────────────────────────
create or replace function app.current_user_org_ids()
returns uuid[] language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct organization_id), '{}'::uuid[])
  from public.staff_memberships
  where user_id = (select auth.uid())
$$;

create or replace function app.current_user_branch_ids()
returns uuid[] language sql stable security definer
set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct b.id), '{}'::uuid[])
  from public.branches b
  join public.staff_memberships m on m.organization_id = b.organization_id
  where m.user_id = (select auth.uid())
    and (m.branch_id is null or m.branch_id = b.id)   -- null branch_id = org-wide (owner)
$$;

create or replace function app.is_owner(p_org uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.staff_memberships
    where user_id = (select auth.uid())
      and organization_id = p_org
      and role = 'owner'
  )
$$;

grant execute on function app.current_user_org_ids() to authenticated;
grant execute on function app.current_user_branch_ids() to authenticated;
grant execute on function app.is_owner(uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────
-- RLS — enabled + forced on every tenant table, default deny
-- ─────────────────────────────────────────────────────────────────────────
alter table organizations enable row level security;
alter table organizations force row level security;
create policy organizations_select on organizations for select to authenticated
  using (id = any (app.current_user_org_ids()));
create policy organizations_update on organizations for update to authenticated
  using (app.is_owner(id)) with check (app.is_owner(id));

alter table gyms enable row level security;
alter table gyms force row level security;
create policy gyms_select on gyms for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));
create policy gyms_all_owner on gyms for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

alter table branches enable row level security;
alter table branches force row level security;
create policy branches_select on branches for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and id = any (app.current_user_branch_ids())
  );
create policy branches_all_owner on branches for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

alter table staff_memberships enable row level security;
alter table staff_memberships force row level security;
create policy staff_memberships_select on staff_memberships for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));
create policy staff_memberships_write_owner on staff_memberships for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

alter table members enable row level security;
alter table members force row level security;
create policy members_select on members for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );
create policy members_insert on members for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );
create policy members_update on members for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );

alter table membership_plans enable row level security;
alter table membership_plans force row level security;
create policy plans_select on membership_plans for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));
create policy plans_write_owner on membership_plans for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

alter table member_subscriptions enable row level security;
alter table member_subscriptions force row level security;
create policy subscriptions_select on member_subscriptions for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );
create policy subscriptions_insert on member_subscriptions for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );
create policy subscriptions_update on member_subscriptions for update to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );

alter table payments enable row level security;
alter table payments force row level security;
create policy payments_select on payments for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );
create policy payments_insert on payments for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
  );
create policy payments_confirm_owner on payments for update to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));
