-- 0084 — Saved WhatsApp audiences and server-owned broadcast delivery.
--
-- A "group" in MyFitDesk is a saved audience. It is deliberately not a
-- WhatsApp chat group: a broadcast fans out one private, auditable template
-- message per eligible member. The existing bulk run/recipient tables stay
-- the campaign ledger; whatsapp_messages remains the one durable delivery
-- queue used by reminders, receipts and broadcasts.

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

-- Extend the existing campaign ledger instead of creating a second history.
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

-- Recompute one campaign from its recipient ledger. The queue worker calls
-- this after terminal recipient outcomes; owners may call it through a
-- server action when refreshing history. The explicit authorization check
-- is required because this function updates through RLS.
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
         completed_at = case when v_pending = 0 then coalesce(completed_at, now()) else null end
   where id = p_run_id;
end;
$$;

revoke all on function public.refresh_bulk_communication_run(uuid) from public, anon;
grant execute on function public.refresh_bulk_communication_run(uuid) to authenticated, service_role;
