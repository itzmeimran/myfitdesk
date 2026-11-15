-- 0168: recurring access schedules for plan groups.
--
-- This is deliberately device-neutral. It records the owner's entitlement
-- rules and provides one OR-based decision function, but it does not send a
-- biometric command. A device adapter may enforce these rules only after its
-- exact command profile is physically verified.

alter table public.plan_groups
  add column access_mode text not null default 'unrestricted',
  add column entry_early_minutes smallint not null default 0,
  add column entry_late_minutes smallint not null default 0,
  add column access_schedule_revision bigint not null default 0;

alter table public.plan_groups
  add constraint plan_groups_access_mode_check
    check (access_mode in ('unrestricted', 'scheduled')),
  add constraint plan_groups_entry_early_minutes_check
    check (entry_early_minutes between 0 and 120),
  add constraint plan_groups_entry_late_minutes_check
    check (entry_late_minutes between 0 and 120),
  add constraint plan_groups_access_schedule_revision_check
    check (access_schedule_revision >= 0);

comment on column public.plan_groups.access_mode is
  'unrestricted allows any time during an active term; scheduled requires a matching weekly window.';
comment on column public.plan_groups.access_schedule_revision is
  'Monotonic owner-edit revision for future, capability-gated device reconciliation.';

create table public.plan_group_access_windows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  group_id uuid not null,
  weekday smallint not null check (weekday between 1 and 7),
  start_time time without time zone not null,
  end_time time without time zone not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (group_id, organization_id)
    references public.plan_groups (id, organization_id) on delete cascade,
  constraint plan_group_access_windows_order_check check (start_time < end_time),
  unique (group_id, weekday, start_time, end_time),
  unique (id, organization_id)
);

create index plan_group_access_windows_lookup_idx
  on public.plan_group_access_windows (organization_id, group_id, weekday, start_time);

create trigger set_updated_at before update on public.plan_group_access_windows
  for each row execute function app.set_updated_at();

alter table public.plan_group_access_windows enable row level security;
alter table public.plan_group_access_windows force row level security;

create policy plan_group_access_windows_select
  on public.plan_group_access_windows for select to authenticated
  using (organization_id = any (app.current_user_org_ids()));

create policy plan_group_access_windows_insert_owner
  on public.plan_group_access_windows for insert to authenticated
  with check (app.is_owner(organization_id));
create policy plan_group_access_windows_update_owner
  on public.plan_group_access_windows for update to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));
create policy plan_group_access_windows_delete_owner
  on public.plan_group_access_windows for delete to authenticated
  using (app.is_owner(organization_id));

grant select, insert, update, delete on public.plan_group_access_windows to authenticated;
grant all on public.plan_group_access_windows to service_role;

-- One atomic owner mutation. The app still applies its shared platform-billing
-- write guard before calling this RPC; RLS independently limits the row to the
-- signed-in owner's organization.
create or replace function public.save_plan_group_access_schedule(
  p_group_id uuid,
  p_access_mode text,
  p_entry_early_minutes integer,
  p_entry_late_minutes integer,
  p_windows jsonb
)
returns void
language plpgsql
security invoker
set search_path = public, app, pg_temp
as $$
declare
  v_organization_id uuid;
  v_count integer;
begin
  if p_access_mode not in ('unrestricted', 'scheduled') then
    raise exception 'Invalid access mode.' using errcode = '22023';
  end if;
  if p_entry_early_minutes not between 0 and 120
     or p_entry_late_minutes not between 0 and 120 then
    raise exception 'Entry allowance must be between 0 and 120 minutes.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_windows, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_windows, '[]'::jsonb)) > 100 then
    raise exception 'Invalid access windows.' using errcode = '22023';
  end if;

  select organization_id into v_organization_id
    from public.plan_groups where id = p_group_id for update;
  if not found then
    raise exception 'Group not found.' using errcode = 'P0002';
  end if;

  with parsed as (
    select x.weekday, x.start_time, x.end_time
      from jsonb_to_recordset(coalesce(p_windows, '[]'::jsonb))
        as x(weekday integer, start_time text, end_time text)
  )
  select count(*) into v_count from parsed;

  if p_access_mode = 'scheduled' and v_count = 0 then
    raise exception 'Add at least one access window.' using errcode = '22023';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(coalesce(p_windows, '[]'::jsonb))
        as x(weekday integer, start_time text, end_time text)
     where x.weekday not between 1 and 7
        or x.start_time is null or x.end_time is null
        or x.start_time !~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'
        or x.end_time !~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'
        or x.start_time::time >= x.end_time::time
  ) then
    raise exception 'Each window needs a valid day and an end time after its start time.' using errcode = '22023';
  end if;

  update public.plan_groups
     set access_mode = p_access_mode,
         entry_early_minutes = case when p_access_mode = 'scheduled' then p_entry_early_minutes else 0 end,
         entry_late_minutes = case when p_access_mode = 'scheduled' then p_entry_late_minutes else 0 end,
         access_schedule_revision = access_schedule_revision + 1
   where id = p_group_id;

  delete from public.plan_group_access_windows where group_id = p_group_id;

  if p_access_mode = 'scheduled' then
    insert into public.plan_group_access_windows
      (organization_id, group_id, weekday, start_time, end_time)
    select v_organization_id, p_group_id, x.weekday, x.start_time::time, x.end_time::time
      from jsonb_to_recordset(p_windows)
        as x(weekday integer, start_time text, end_time text)
     order by x.weekday, x.start_time::time, x.end_time::time;
  end if;
end;
$$;

revoke all on function public.save_plan_group_access_schedule(uuid, text, integer, integer, jsonb)
  from public, anon;
grant execute on function public.save_plan_group_access_schedule(uuid, text, integer, integer, jsonb)
  to authenticated;

-- The canonical decision is OR-based across live memberships. A scheduled
-- Zumba/PT term can add access, but can never narrow an unrestricted General
-- Gym term held by the same member. Scheduled matches sort first only so a
-- future attendance classifier can attribute an entry to the specific class.
create or replace function app.member_access_decision_at(
  p_member_id uuid,
  p_at timestamptz default now()
)
returns table (
  allowed boolean,
  reason text,
  subscription_id uuid,
  group_id uuid,
  group_name text,
  window_id uuid
)
language sql
stable
security invoker
set search_path = public, app, pg_temp
as $$
  with member_context as (
    select m.id, m.organization_id, b.timezone,
           p_at at time zone b.timezone as local_at,
           (p_at at time zone b.timezone)::date as local_date
      from public.members m
      join public.branches b on b.id = m.branch_id and b.organization_id = m.organization_id
     where m.id = p_member_id and m.deleted_at is null
  ), active_terms as (
    select s.id as subscription_id, s.group_id, g.name as group_name,
           g.access_mode, g.entry_early_minutes, g.entry_late_minutes,
           c.local_at, c.local_date
      from member_context c
      join public.member_subscriptions s on s.member_id = c.id and s.organization_id = c.organization_id
      join public.plan_groups g on g.id = s.group_id and g.organization_id = s.organization_id
     where s.deleted_at is null and s.status = 'active'
       and c.local_date between s.start_date and s.end_date
  ), scheduled_matches as (
    select true as allowed, 'scheduled_window'::text as reason,
           a.subscription_id, a.group_id, a.group_name, w.id as window_id, 0 as priority
      from active_terms a
      join public.plan_group_access_windows w
        on w.group_id = a.group_id
       and w.organization_id = (select organization_id from member_context)
       and w.weekday = extract(isodow from a.local_date)::integer
     where a.access_mode = 'scheduled'
       and a.local_at >= a.local_date + w.start_time - make_interval(mins => a.entry_early_minutes)
       and a.local_at <= a.local_date + w.end_time + make_interval(mins => a.entry_late_minutes)
  ), unrestricted_matches as (
    select true as allowed, 'unrestricted_membership'::text as reason,
           a.subscription_id, a.group_id, a.group_name, null::uuid as window_id, 1 as priority
      from active_terms a where a.access_mode = 'unrestricted'
  ), winner as (
    select * from scheduled_matches
    union all
    select * from unrestricted_matches
    order by priority, group_name, subscription_id
    limit 1
  )
  select w.allowed, w.reason, w.subscription_id, w.group_id, w.group_name, w.window_id
    from winner w
  union all
  select false,
         case when exists(select 1 from active_terms) then 'outside_schedule' else 'no_active_membership' end,
         null::uuid, null::uuid, null::text, null::uuid
   where not exists (select 1 from winner);
$$;

revoke all on function app.member_access_decision_at(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function app.member_access_decision_at(uuid, timestamptz) to service_role;
