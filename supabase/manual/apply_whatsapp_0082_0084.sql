-- Manual Supabase SQL Editor bundle for MyFitDesk WhatsApp changes.
--
-- Consolidates:
--   0082_whatsapp_webhook_subscription_status.sql
--   0083_whatsapp_credit_package_1k.sql
--   0084_whatsapp_audiences_and_server_broadcasts.sql
--
-- IMPORTANT:
--   * Run this against the intended Supabase project only once.
--   * This applies schema/data changes but deliberately does not modify
--     supabase_migrations.schema_migrations.
--   * The transaction makes the operation all-or-nothing. If any statement
--     fails, PostgreSQL rolls the entire bundle back.

begin;

-- Fail early with a useful message when an older prerequisite is absent.
do $$
begin
  if to_regclass('public.whatsapp_credit_packages') is null then
    raise exception 'Missing prerequisite public.whatsapp_credit_packages (migration 0065).';
  end if;
  if to_regclass('public.whatsapp_platform_status') is null then
    raise exception 'Missing prerequisite public.whatsapp_platform_status (migration 0076).';
  end if;
  if to_regclass('public.organizations') is null then
    raise exception 'Missing prerequisite public.organizations.';
  end if;
  if to_regclass('public.branches') is null then
    raise exception 'Missing prerequisite public.branches.';
  end if;
  if to_regclass('public.members') is null then
    raise exception 'Missing prerequisite public.members.';
  end if;
  if to_regclass('public.bulk_communication_runs') is null then
    raise exception 'Missing prerequisite public.bulk_communication_runs (migration 0059).';
  end if;
  if to_regclass('public.bulk_communication_recipients') is null then
    raise exception 'Missing prerequisite public.bulk_communication_recipients (migration 0059).';
  end if;
  if to_regclass('public.whatsapp_messages') is null then
    raise exception 'Missing prerequisite public.whatsapp_messages.';
  end if;
  if to_regprocedure('app.is_owner(uuid)') is null then
    raise exception 'Missing prerequisite app.is_owner(uuid).';
  end if;
  if to_regprocedure('app.is_service_role()') is null then
    raise exception 'Missing prerequisite app.is_service_role() (migration 0063).';
  end if;
  if to_regprocedure('app.set_updated_at()') is null then
    raise exception 'Missing prerequisite app.set_updated_at().';
  end if;

  -- The canonical 0084 migration is intentionally single-application.
  if to_regclass('public.communication_groups') is not null
     or to_regclass('public.communication_group_members') is not null then
    raise exception 'WhatsApp audience tables already exist; stop instead of re-running 0084.';
  end if;
end;
$$;

-- 0082 — Persist whether the app successfully subscribed the managed WABA
-- to Meta webhook delivery, or the latest subscription error. The table is
-- a platform-wide singleton and contains no tenant data.
alter table public.whatsapp_platform_status
  add column if not exists managed_webhook_subscribed_at timestamptz,
  add column if not exists managed_webhook_subscription_error text;

comment on column public.whatsapp_platform_status.managed_webhook_subscribed_at is
  'When this app last successfully confirmed with Meta (POST /{waba_id}/subscribed_apps) that it is subscribed to receive webhook events for the managed WABA. Null means never confirmed. A non-null value does not by itself prove Meta is actually delivering events — the App Dashboard''s own Webhook Callback URL/Verify Token must also be configured for that; see whatsapp_integrations.last_webhook_at for proof events have actually arrived.';
comment on column public.whatsapp_platform_status.managed_webhook_subscription_error is
  'The most recent error message from Meta when subscribing the app to the managed WABA''s webhook events failed (e.g. invalid token, missing whatsapp_business_management permission). Cleared to null the next time the subscription attempt succeeds. Null alongside managed_webhook_subscribed_at also null means it has simply never been attempted yet (no managed send has happened).';

create or replace function public.record_managed_webhook_subscription(
  p_ok boolean,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  insert into public.whatsapp_platform_status
    (id, managed_webhook_subscribed_at, managed_webhook_subscription_error, updated_at)
  values (
    'singleton',
    case when p_ok then now() else null end,
    case when p_ok then null else p_error end,
    now()
  )
  on conflict (id) do update
    set managed_webhook_subscribed_at = case
          when p_ok then now()
          else whatsapp_platform_status.managed_webhook_subscribed_at
        end,
        managed_webhook_subscription_error = case
          when p_ok then null
          else p_error
        end,
        updated_at = now();
end;
$$;

revoke all on function public.record_managed_webhook_subscription(boolean, text)
  from public, anon;
grant execute on function public.record_managed_webhook_subscription(boolean, text)
  to authenticated, service_role;

-- 0083 — Seed all currently offered WhatsApp credit packages, including
-- the lower-commitment INR 399 / 1,000-credit option. Existing package rows
-- are preserved.
insert into public.whatsapp_credit_packages
  (code, name, credits, price_minor, currency, sort_order)
values
  ('wa_credits_1k', '1,000 credits', 1000, 39900, 'INR', 0),
  ('wa_credits_5k', '5,000 credits', 5000, 100000, 'INR', 1),
  ('wa_credits_25k', '25,000 credits', 25000, 500000, 'INR', 2)
on conflict (code) do nothing;

-- 0084 — Saved WhatsApp audiences and server-owned broadcast delivery.
-- A MyFitDesk group is a saved audience, not a WhatsApp chat group. A
-- broadcast sends one private, auditable template message per member.
create table public.communication_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  name text not null check (char_length(trim(name)) between 1 and 80),
  description text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  unique (organization_id, branch_id, name),
  constraint communication_groups_branch_org_fk
    foreign key (branch_id, organization_id)
    references public.branches(id, organization_id) on delete cascade
);

create index communication_groups_org_branch_idx
  on public.communication_groups (organization_id, branch_id, created_at desc);

alter table public.communication_groups enable row level security;
alter table public.communication_groups force row level security;
revoke all on table public.communication_groups from anon, authenticated;
grant select, insert, update, delete on table public.communication_groups to authenticated;

create policy communication_groups_select_owner
  on public.communication_groups for select to authenticated
  using (app.is_owner(organization_id));
create policy communication_groups_insert_owner
  on public.communication_groups for insert to authenticated
  with check (app.is_owner(organization_id) and created_by = (select auth.uid()));
create policy communication_groups_update_owner
  on public.communication_groups for update to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));
create policy communication_groups_delete_owner
  on public.communication_groups for delete to authenticated
  using (app.is_owner(organization_id));

create trigger set_updated_at before update on public.communication_groups
  for each row execute function app.set_updated_at();

create table public.communication_group_members (
  group_id uuid not null,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null,
  added_at timestamptz not null default now(),
  primary key (group_id, member_id),
  constraint communication_group_members_group_org_fk
    foreign key (group_id, organization_id)
    references public.communication_groups(id, organization_id) on delete cascade,
  constraint communication_group_members_member_org_fk
    foreign key (member_id, organization_id)
    references public.members(id, organization_id) on delete cascade
);

create index communication_group_members_org_member_idx
  on public.communication_group_members (organization_id, member_id);

alter table public.communication_group_members enable row level security;
alter table public.communication_group_members force row level security;
revoke all on table public.communication_group_members from anon, authenticated;
grant select, insert, delete on table public.communication_group_members to authenticated;

create policy communication_group_members_select_owner
  on public.communication_group_members for select to authenticated
  using (app.is_owner(organization_id));
create policy communication_group_members_insert_owner
  on public.communication_group_members for insert to authenticated
  with check (app.is_owner(organization_id));
create policy communication_group_members_delete_owner
  on public.communication_group_members for delete to authenticated
  using (app.is_owner(organization_id));

-- Extend the existing campaign ledger instead of creating parallel history.
alter table public.bulk_communication_runs
  drop constraint if exists bulk_communication_runs_category_check;
alter table public.bulk_communication_runs
  add constraint bulk_communication_runs_category_check
  check (category in ('due', 'expiring_soon', 'expired', 'broadcast'));

alter table public.bulk_communication_runs
  add column if not exists audience_type text not null default 'status'
    check (audience_type in ('status', 'group')),
  add column if not exists group_id uuid,
  add column if not exists meta_template_name text,
  add column if not exists template_language text,
  add column if not exists template_category text
    check (template_category is null or template_category in ('utility', 'marketing', 'authentication')),
  add column if not exists template_parameter_format text
    check (template_parameter_format is null or template_parameter_format in ('named', 'positional')),
  add column if not exists template_parameters jsonb;

alter table public.bulk_communication_runs
  add constraint bulk_communication_runs_group_org_fk
  foreign key (group_id, organization_id)
  references public.communication_groups(id, organization_id) on delete restrict;

create index bulk_communication_runs_group_created_idx
  on public.bulk_communication_runs (group_id, created_at desc)
  where group_id is not null;

alter table public.bulk_communication_recipients
  drop constraint if exists bulk_communication_recipients_status_check;
alter table public.bulk_communication_recipients
  add constraint bulk_communication_recipients_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'skipped'));

alter table public.whatsapp_messages
  add column if not exists bulk_run_id uuid
    references public.bulk_communication_runs(id) on delete set null,
  add column if not exists bulk_recipient_id uuid
    references public.bulk_communication_recipients(id) on delete set null;

create index whatsapp_messages_bulk_run_idx
  on public.whatsapp_messages (bulk_run_id, created_at)
  where bulk_run_id is not null;
create unique index whatsapp_messages_bulk_recipient_uq
  on public.whatsapp_messages (bulk_recipient_id)
  where bulk_recipient_id is not null;

-- Recompute one campaign from its recipient ledger. SECURITY DEFINER is
-- required for the update-through-RLS path; the body performs its own
-- service-role/organization-owner authorization check before updating.
create or replace function public.refresh_bulk_communication_run(p_run_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org_id uuid;
  v_sent integer;
  v_failed integer;
  v_pending integer;
begin
  select organization_id into v_org_id
    from public.bulk_communication_runs
   where id = p_run_id;

  if v_org_id is null then return; end if;
  if not (app.is_service_role() or app.is_owner(v_org_id)) then
    raise exception 'Not authorized to refresh this campaign.' using errcode = '42501';
  end if;

  select
    count(*) filter (where status = 'sent'),
    count(*) filter (where status in ('failed', 'skipped')),
    count(*) filter (where status in ('pending', 'sending'))
  into v_sent, v_failed, v_pending
  from public.bulk_communication_recipients
  where run_id = p_run_id;

  update public.bulk_communication_runs
     set sent_count = v_sent,
         failed_count = v_failed,
         status = case
           when v_pending > 0 then 'running'
           when v_sent = 0 and v_failed > 0 then 'failed'
           else 'completed'
         end,
         completed_at = case
           when v_pending = 0 then coalesce(completed_at, now())
           else null
         end
   where id = p_run_id;
end;
$$;

revoke all on function public.refresh_bulk_communication_run(uuid) from public, anon;
grant execute on function public.refresh_bulk_communication_run(uuid) to authenticated, service_role;

commit;

-- Verification result: every column should return true, and package_count
-- should return 3. These statements do not modify the database.
select
  to_regprocedure('public.record_managed_webhook_subscription(boolean,text)') is not null as webhook_status_function_created,
  to_regclass('public.communication_groups') is not null as communication_groups_created,
  to_regclass('public.communication_group_members') is not null as communication_group_members_created,
  to_regprocedure('public.refresh_bulk_communication_run(uuid)') is not null as refresh_function_created,
  exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'whatsapp_messages'
      and column_name = 'bulk_run_id'
  ) as whatsapp_bulk_link_created,
  (
    select count(*)
    from public.whatsapp_credit_packages
    where code in ('wa_credits_1k', 'wa_credits_5k', 'wa_credits_25k')
  ) as package_count;
