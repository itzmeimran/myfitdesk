begin;
-- 0115 — Staff attendance (Smart Access).
--
-- Staff punch on the same eSSL device as members. Their enrollment IDs are
-- mapped separately (staff_biometric_enrollments) and their punches kept in
-- their own table (staff_attendance_events), because a staff member is a
-- staff_memberships row, not a members row, and member attendance must stay
-- member-only (it feeds the membership calendar and percentages).
--
-- Every punch is kept with its exact time; nothing here collapses several
-- check-ins into one. One enrollment ID belongs to exactly one person at a
-- gym, member OR staff, enforced by triggers in both directions.
--
-- Visibility: the owner sees every staff punch; a staff member or trainer sees
-- only their own. Writes: ingest_biometric_attendance (service role) for
-- events; the owner for mappings.

create table if not exists public.staff_biometric_enrollments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  staff_membership_id uuid not null references public.staff_memberships (id) on delete cascade,
  integration_id uuid not null,
  essl_enrollment_id text not null
    check (essl_enrollment_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_biometric_enrollments_enrollment_key unique (integration_id, essl_enrollment_id),
  constraint staff_biometric_enrollments_staff_key unique (integration_id, staff_membership_id),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);

create trigger set_updated_at before update on public.staff_biometric_enrollments
  for each row execute function app.set_updated_at();

-- The staff member must belong to the same gym as the mapping, and an
-- enrollment ID may not already belong to a member (and the reverse below).
create or replace function app.staff_enrollment_guard()
returns trigger
language plpgsql
set search_path = public, app, pg_temp
as $$
begin
  if not exists (
    select 1 from public.staff_memberships s
     where s.id = new.staff_membership_id and s.organization_id = new.organization_id
  ) then
    raise exception 'That staff member does not belong to this gym.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.member_biometric_enrollments m
     where m.integration_id = new.integration_id and m.essl_enrollment_id = new.essl_enrollment_id
  ) then
    raise exception 'That enrollment ID is already linked to a member at this gym.' using errcode = '23505';
  end if;
  if tg_op = 'UPDATE' and (new.staff_membership_id is distinct from old.staff_membership_id
      or new.organization_id is distinct from old.organization_id
      or new.integration_id is distinct from old.integration_id) then
    raise exception 'An enrollment mapping cannot be moved to another person or gym.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger staff_enrollment_guard
  before insert or update on public.staff_biometric_enrollments
  for each row execute function app.staff_enrollment_guard();

-- SECURITY DEFINER: the caller (staff) cannot read staff mappings under RLS,
-- and the check must see every one of them.
create or replace function app.member_enrollment_vs_staff_guard()
returns trigger
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
begin
  if exists (
    select 1 from public.staff_biometric_enrollments s
     where s.integration_id = new.integration_id and s.essl_enrollment_id = new.essl_enrollment_id
  ) then
    raise exception 'That enrollment ID is already linked to a staff member at this gym.' using errcode = '23505';
  end if;
  return new;
end;
$$;
create trigger member_enrollment_vs_staff_guard
  before insert or update of essl_enrollment_id on public.member_biometric_enrollments
  for each row execute function app.member_enrollment_vs_staff_guard();

create table if not exists public.staff_attendance_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  staff_membership_id uuid not null references public.staff_memberships (id) on delete cascade,
  integration_id uuid not null,
  essl_enrollment_id text not null,
  device_id text check (device_id is null or char_length(device_id) <= 64),
  event_type text not null default 'unknown' check (event_type in ('check_in', 'check_out', 'unknown')),
  event_timestamp timestamptz not null,
  received_at timestamptz not null default now(),
  external_event_id text check (external_event_id is null or char_length(external_event_id) <= 128),
  created_at timestamptz not null default now(),
  foreign key (integration_id, organization_id)
    references public.biometric_integrations (id, organization_id) on delete restrict
);
create unique index if not exists staff_attendance_events_external_uq
  on public.staff_attendance_events (integration_id, external_event_id) where external_event_id is not null;
create unique index if not exists staff_attendance_events_natural_uq
  on public.staff_attendance_events (integration_id, essl_enrollment_id, coalesce(device_id, ''), event_timestamp);
create index if not exists staff_attendance_events_staff_ts_idx
  on public.staff_attendance_events (staff_membership_id, event_timestamp);
create index if not exists staff_attendance_events_org_ts_idx
  on public.staff_attendance_events (organization_id, event_timestamp);

alter table public.staff_biometric_enrollments enable row level security;
alter table public.staff_biometric_enrollments force row level security;
alter table public.staff_attendance_events enable row level security;
alter table public.staff_attendance_events force row level security;

-- Owner manages mappings; the person themself may read their own.
create policy staff_biometric_enrollments_select on public.staff_biometric_enrollments
  for select to authenticated
  using (
    app.smart_access_active(organization_id)
    and (
      app.is_owner(organization_id)
      or exists (select 1 from public.staff_memberships s
                  where s.id = staff_membership_id and s.user_id = auth.uid())
    )
  );
create policy staff_biometric_enrollments_insert on public.staff_biometric_enrollments
  for insert to authenticated
  with check (app.is_owner(organization_id) and app.smart_access_active(organization_id));
create policy staff_biometric_enrollments_update on public.staff_biometric_enrollments
  for update to authenticated
  using (app.is_owner(organization_id) and app.smart_access_active(organization_id))
  with check (app.is_owner(organization_id) and app.smart_access_active(organization_id));
create policy staff_biometric_enrollments_delete on public.staff_biometric_enrollments
  for delete to authenticated
  using (app.is_owner(organization_id) and app.smart_access_active(organization_id));

-- Punches: no client write policy at all.
create policy staff_attendance_events_select on public.staff_attendance_events
  for select to authenticated
  using (
    app.smart_access_active(organization_id)
    and (
      app.is_owner(organization_id)
      or exists (select 1 from public.staff_memberships s
                  where s.id = staff_membership_id and s.user_id = auth.uid())
    )
  );

grant select, insert, update, delete on public.staff_biometric_enrollments to authenticated;
grant select on public.staff_attendance_events to authenticated;

-- Ingest now resolves an enrollment ID to a member first, then to a staff
-- member. Same signature, so existing grants carry over; re-stated below.
create or replace function public.ingest_biometric_attendance(
  p_integration_id uuid,
  p_events jsonb,
  p_covered_until timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_int public.biometric_integrations%rowtype;
  v_job uuid;
  v_event jsonb;
  v_total integer := 0;
  v_accepted integer := 0;
  v_duplicates integer := 0;
  v_failed integer := 0;
  v_enrollment text;
  v_ts_text text;
  v_ts timestamptz;
  v_type text;
  v_member uuid;
  v_staff uuid;
  v_reason text;
  v_rows integer;
  v_status text;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'events must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 1000 then
    raise exception 'At most 1000 events per request' using errcode = '22023';
  end if;

  select * into v_int from public.biometric_integrations where id = p_integration_id for update;
  if not found then
    raise exception 'Unknown integration' using errcode = 'P0002';
  end if;
  if not v_int.is_enabled
     or v_int.configuration_status not in ('connected', 'verified')
     or not app.smart_access_entitled(v_int.organization_id) then
    raise exception 'Integration is not accepting events' using errcode = 'P0001';
  end if;

  insert into public.biometric_sync_jobs (organization_id, integration_id, sync_type, status, started_at)
  values (v_int.organization_id, v_int.id, 'attendance_push', 'running', now())
  returning id into v_job;

  for v_event in select value from jsonb_array_elements(p_events) loop
    v_total := v_total + 1;
    v_reason := null;
    v_member := null;
    v_staff := null;
    v_enrollment := btrim(coalesce(v_event ->> 'enrollment_id', ''));
    v_ts_text := btrim(coalesce(v_event ->> 'timestamp', ''));
    v_type := coalesce(nullif(v_event ->> 'type', ''), 'unknown');

    if v_enrollment = '' then
      v_reason := 'missing_enrollment_id';
    elsif v_ts_text !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
      v_reason := 'timestamp_needs_utc_offset';
    elsif v_type not in ('check_in', 'check_out', 'unknown') then
      v_reason := 'unknown_event_type';
    else
      begin
        v_ts := v_ts_text::timestamptz;
      exception when others then
        v_reason := 'invalid_timestamp';
      end;
      if v_reason is null and v_ts > now() + interval '10 minutes' then
        v_reason := 'future_timestamp';
      end if;
    end if;

    if v_reason is null then
      select e.member_id into v_member
        from public.member_biometric_enrollments e
       where e.integration_id = v_int.id and e.essl_enrollment_id = v_enrollment;
      if v_member is null then
        select s.staff_membership_id into v_staff
          from public.staff_biometric_enrollments s
         where s.integration_id = v_int.id and s.essl_enrollment_id = v_enrollment;
      end if;
      if v_member is null and v_staff is null then
        v_reason := 'unknown_enrollment';
      end if;
    end if;

    if v_reason is not null then
      v_failed := v_failed + 1;
      insert into public.biometric_sync_job_items (organization_id, job_id, essl_enrollment_id, command, status, error)
      values (v_int.organization_id, v_job, nullif(left(v_enrollment, 32), ''), 'ingest_event', 'failed', v_reason);
      continue;
    end if;

    if v_member is not null then
      insert into public.member_attendance_events
        (organization_id, member_id, integration_id, essl_enrollment_id, device_id, event_type, event_timestamp, external_event_id)
      values
        (v_int.organization_id, v_member, v_int.id, v_enrollment,
         nullif(left(btrim(coalesce(v_event ->> 'device_id', '')), 64), ''),
         v_type, v_ts,
         nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
      on conflict do nothing;
    else
      insert into public.staff_attendance_events
        (organization_id, staff_membership_id, integration_id, essl_enrollment_id, device_id, event_type, event_timestamp, external_event_id)
      values
        (v_int.organization_id, v_staff, v_int.id, v_enrollment,
         nullif(left(btrim(coalesce(v_event ->> 'device_id', '')), 64), ''),
         v_type, v_ts,
         nullif(left(btrim(coalesce(v_event ->> 'external_id', '')), 128), ''))
      on conflict do nothing;
    end if;
    get diagnostics v_rows = row_count;
    if v_rows = 1 then
      v_accepted := v_accepted + 1;
    else
      v_duplicates := v_duplicates + 1;
    end if;
  end loop;

  v_status := case
    when v_failed = 0 then 'completed'
    when v_failed = v_total then 'failed'
    else 'partially_failed'
  end;

  update public.biometric_sync_jobs
     set status = v_status,
         total_records = v_total,
         successful_records = v_accepted + v_duplicates,
         failed_records = v_failed,
         completed_at = now(),
         error_summary = case when v_failed > 0 then v_failed || ' event(s) could not be matched or were invalid.' end
   where id = v_job;

  update public.biometric_integrations
     set last_event_received_at = case when v_total > 0 then now() else last_event_received_at end,
         last_successful_sync_at = case
           when p_covered_until is null then last_successful_sync_at
           else greatest(coalesce(last_successful_sync_at, '-infinity'::timestamptz), least(p_covered_until, now()))
         end,
         last_sync_error = null
   where id = v_int.id;

  return jsonb_build_object('job_id', v_job, 'status', v_status, 'total', v_total,
    'accepted', v_accepted, 'duplicates', v_duplicates, 'failed', v_failed);
end;
$$;

revoke execute on function public.ingest_biometric_attendance(uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.ingest_biometric_attendance(uuid, jsonb, timestamptz) to service_role;
revoke execute on function app.staff_enrollment_guard() from public, anon, authenticated;
revoke execute on function app.member_enrollment_vs_staff_guard() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
