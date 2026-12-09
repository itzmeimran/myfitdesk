-- NULL bounds preserve historical weekly rules. Equal bounds represent a single class.
alter table public.plan_group_access_windows
  drop constraint plan_group_access_windows_group_id_weekday_start_time_end_t_key,
  add column start_date date,
  add column end_date date,
  add check (start_date is null or extract(isodow from start_date) = weekday),
  add check (end_date is null or start_date is null or end_date >= start_date),
  add unique nulls not distinct (group_id, weekday, start_time, end_time, start_date, end_date);

create or replace function public.save_dated_plan_group_access_schedule(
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
      (organization_id, group_id, weekday, start_time, end_time, start_date, end_date)
    select v_organization_id, p_group_id, x.weekday, x.start_time::time, x.end_time::time, x.start_date, x.end_date
      from jsonb_to_recordset(p_windows)
        as x(weekday integer, start_time text, end_time text, start_date date, end_date date)
     order by x.weekday, x.start_time::time, x.end_time::time;
  end if;
end;
$$;

revoke all on function public.save_dated_plan_group_access_schedule(uuid, text, integer, integer, jsonb)
  from public, anon;
grant execute on function public.save_dated_plan_group_access_schedule(uuid, text, integer, integer, jsonb)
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
       and (w.start_date is null or a.local_date >= w.start_date)
       and (w.end_date is null or a.local_date <= w.end_date)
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

-- Older clients can still manage weekly schedules. Refuse to discard bounds that
-- their editors cannot represent when replacing an entire group's windows.
create or replace function public.save_plan_group_access_schedule(
  p_group_id uuid, p_access_mode text, p_entry_early_minutes integer,
  p_entry_late_minutes integer, p_windows jsonb
) returns void language plpgsql security invoker set search_path = public, app, pg_temp as $$
begin
  perform 1 from public.plan_groups where id = p_group_id for update;
  if exists (select 1 from public.plan_group_access_windows where group_id = p_group_id
             and (start_date is not null or end_date is not null)) then
    raise exception 'Reopen this schedule in the updated Plans editor.';
  end if;
  perform public.save_dated_plan_group_access_schedule(p_group_id, p_access_mode,
    p_entry_early_minutes, p_entry_late_minutes, p_windows);
end;
$$;
