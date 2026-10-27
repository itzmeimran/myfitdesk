-- 0142 — a member's device ID is their member ID.
--
-- Until now the first enrollment gave a member "the next free number" (100, 101, …). The owner
-- wants the member ID already printed on the profile (e.g. GS99398A: gym initials, five phone
-- digits, a letter) to be the ID on the device, so the device, the profile and the ID card all
-- show the same value.
--
-- Only the allocator changes. `queue_biometric_command` already treats the allocated value as a
-- starting preference: if that value is already held on the device, or already linked to
-- someone on that device, it reserves a different free numeric PIN instead. So a clash degrades
-- to the old behaviour rather than failing. Members who already hold a number keep it (the
-- allocator returns the existing mapping first, as before).
--
-- The device accepts letter IDs of this shape: user ZZ84748A held a fingerprint and passed the
-- date tests on device NYU7252101091 on 2026-10-25 (SMART-ACCESS.md).

create or replace function public.allocate_biometric_enrollment(p_member_id uuid, p_device_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_member public.members%rowtype;
  v_int public.biometric_integrations%rowtype;
  v_existing text;
  v_next bigint;
  v_id text;
  v_serial text;
begin
  select * into v_member from public.members where id = p_member_id;
  if not found or v_member.deleted_at is not null then
    raise exception 'Member not found.' using errcode = 'P0002';
  end if;
  if auth.uid() is null
     or not (v_member.organization_id = any (app.current_user_org_ids()))
     or not app.is_owner_or_staff(v_member.organization_id)
     or not (v_member.branch_id = any (app.current_user_branch_ids())) then
    raise exception 'You cannot enroll this member.' using errcode = '42501';
  end if;
  if not app.smart_access_active(v_member.organization_id) then
    raise exception 'Smart Access is not active for this gym.' using errcode = '42501';
  end if;

  select d.serial into v_serial from public.biometric_devices d
   where d.id = p_device_id and d.organization_id = v_member.organization_id;

  -- One allocation at a time per gym.
  select * into v_int from public.biometric_integrations
   where organization_id = v_member.organization_id and provider = 'essl' for update;
  if not found then
    raise exception 'Smart Access is not set up for this gym.' using errcode = 'P0002';
  end if;

  select essl_enrollment_id into v_existing from public.member_biometric_enrollments
   where integration_id = v_int.id and member_id = p_member_id;
  if v_existing is not null then
    return jsonb_build_object('enrollment_id', v_existing, 'allocated', false);
  end if;

  -- Preferred: the member ID, when it fits the ID shape and nobody else in the gym holds it.
  if v_member.member_code is not null
     and v_member.member_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$'
     and not exists (
       select 1 from public.biometric_enrollment_ids x
        where x.integration_id = v_int.id and x.enrollment_id = v_member.member_code) then
    v_id := v_member.member_code;
  else
    -- Fallback: the lowest free number at or above the floor. Candidates are the floor and
    -- every number just after a taken one; the first that is itself free wins.
    select min(c.n) into v_next
      from (
        select v_int.enrollment_id_floor::bigint as n
        union all
        select l.enrollment_number + 1
          from public.biometric_enrollment_ids l
         where l.integration_id = v_int.id and l.enrollment_number >= v_int.enrollment_id_floor
      ) c
     where not exists (
       select 1 from public.biometric_enrollment_ids x
        where x.integration_id = v_int.id and x.enrollment_number = c.n);
    if v_next is null or v_next > 999999999 then
      raise exception 'No free enrollment numbers are left.' using errcode = '53400';
    end if;
    v_id := v_next::text;
  end if;

  insert into public.biometric_enrollment_ids
    (organization_id, integration_id, enrollment_id, holder, member_id, source, origin_device_serial)
  values (v_member.organization_id, v_int.id, v_id, 'member', p_member_id, 'allocated', v_serial);

  insert into public.member_biometric_enrollments (organization_id, member_id, integration_id, essl_enrollment_id)
  values (v_member.organization_id, p_member_id, v_int.id, v_id);

  return jsonb_build_object('enrollment_id', v_id, 'allocated', true);
end;
$$;
