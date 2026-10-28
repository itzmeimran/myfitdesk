-- 0152 combined: run once in the dev SQL Editor (pgedlnxuuelmtpmbkdwm). Safe to run again.
begin;
-- 0152: a new member's user creation, door permission and scan can go to the device in ONE reply.
-- Requires 0151 (and so everything claim_next_biometric_command already needs).
--
-- Today each command waits for its own device check-in: the device runs it, reports, pauses
-- RequestDelay (2 s) and asks again. A new member needs three (upsert_user, authorize_user, then the
-- scan), so the scan prompt shows 6-11 s after the click (measured on dev 28 Oct). The ADMS protocol
-- lets one reply carry several C:<id>:<command> lines, but this firmware has never been given more
-- than one, so this is OFF everywhere and only turns on:
--   * for ONE member on ONE device, while a row in app.biometric_batch_trials is unexpired and has no
--     outcome yet (armed by supabase/apply/0152_arm_batch_trial.sql), or
--   * for a device whose exact firmware has been accepted (batch_commands_verified_at), set by hand
--     only after the trial has passed on the real device.
--
-- What is combined, and only this: when the claimed command is a new member's upsert_user, that
-- member's queued authorize_user and ONE enroll_face/enroll_fingerprint are sent with it, in that
-- order, and only when the upsert's own claim just verified the device user list for them
-- (inventory_verified_at is set by claim_next_biometric_command). Every other command is unchanged.
--
-- If the device runs only the first line: once the upsert has answered (or lapsed) and the door
-- permission is still unanswered 20 s after the reply, the unanswered lines go back into the ordinary
-- queue, one at a time as before, and the trial is marked 'ignored' so it is not tried again.

alter table public.biometric_device_commands
  add column if not exists batch_lead_id uuid references public.biometric_device_commands(id) on delete set null;
create index if not exists biometric_device_commands_batch_lead_idx
  on public.biometric_device_commands(batch_lead_id) where batch_lead_id is not null;

alter table public.biometric_devices
  add column if not exists batch_commands_firmware text,
  add column if not exists batch_commands_verified_at timestamptz;

create table if not exists app.biometric_batch_trials (
  device_id uuid not null references public.biometric_devices(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  firmware text not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz,
  outcome text check (outcome in ('ignored')),
  outcome_at timestamptz,
  primary key (device_id, member_id)
);
alter table app.biometric_batch_trials enable row level security;
revoke all on app.biometric_batch_trials from public, anon, authenticated;

create or replace function app.biometric_batch_allowed(p_device uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = public, app, pg_temp as $$
  select exists(select 1 from public.biometric_devices d
    where d.id = p_device and d.status = 'active' and d.push_dialect = 'acc' and d.writes_quarantined_at is null
      and nullif(d.firmware, '') is not null
      and ((d.batch_commands_verified_at is not null and d.batch_commands_firmware = d.firmware)
        or exists(select 1 from app.biometric_batch_trials t where t.device_id = d.id and t.member_id = p_member
          and t.firmware = d.firmware and t.outcome is null and t.expires_at > clock_timestamp())));
$$;

create or replace function public.claim_biometric_command_batch(p_serial text)
returns jsonb language plpgsql security definer set search_path = public, app, pg_temp as $$
declare
  v_serial text := upper(btrim(coalesce(p_serial, '')));
  v_dev public.biometric_devices%rowtype;
  v_lead jsonb;
  v_cmd public.biometric_device_commands%rowtype;
  v_next public.biometric_device_commands%rowtype;
  v_batch jsonb := '[]'::jsonb;
  v_has_scan boolean := false;
  v_r record;
begin
  if not app.is_service_role() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  select * into v_dev from public.biometric_devices where serial = v_serial;
  if found then
    -- The same lock claim_next_biometric_command takes (advisory locks are re-entrant in a session).
    perform pg_advisory_xact_lock(hashtextextended('essl-claim:' || v_serial, 0));

    -- A combined reply the device did not run in full: put its unanswered lines back in the queue.
    for v_r in
      select l.id as lead_id, l.device_enrollment_id, l.status = 'succeeded' as user_created
        from public.biometric_device_commands l
       where l.device_serial = v_serial and l.organization_id = v_dev.organization_id
         and l.kind = 'upsert_user' and l.status <> 'sent'
         and exists(select 1 from public.biometric_device_commands s
                     where s.batch_lead_id = l.id and s.kind = 'authorize_user' and s.status = 'sent'
                       and s.sent_at < clock_timestamp() - interval '20 seconds')
    loop
      -- The user exists: send the rest one at a time, as before. It does not: they cannot succeed,
      -- so they are cancelled, exactly as complete_biometric_command cancels queued ones.
      for v_next in
        update public.biometric_device_commands s
           set status = case when v_r.user_created then 'queued' else 'cancelled' end,
               sent_at = case when v_r.user_created then null else s.sent_at end,
               completed_at = case when v_r.user_created then null else now() end,
               batch_lead_id = case when v_r.user_created then null else s.batch_lead_id end,
               result_detail = case when v_r.user_created
                 then 'The device did not run this from a combined reply; sending it on its own.'
                 else 'The device did not finish creating the user.' end
         where s.batch_lead_id = v_r.lead_id and s.status = 'sent' and s.result_code is null
           and s.capture_completed_at is null and s.handback_authorized_at is null
        returning s.*
      loop
        if app.biometric_credential_of(v_next.kind) is null then
          null;
        elsif v_r.user_created then
          perform app.biometric_set_device_credential(v_dev.id, v_next.enrollment_id,
            app.biometric_credential_of(v_next.kind), 'pending');
        else
          perform app.biometric_revert_device_credential(v_dev.id, v_next.enrollment_id,
            app.biometric_credential_of(v_next.kind));
        end if;
      end loop;
      update app.biometric_batch_trials t set outcome = 'ignored', outcome_at = clock_timestamp()
        from public.biometric_device_enrollments e
       where e.id = v_r.device_enrollment_id and t.device_id = e.device_id and t.member_id = e.member_id
         and t.outcome is null;
    end loop;
  end if;

  v_lead := public.claim_next_biometric_command(p_serial);
  if v_lead is null or v_dev.id is null then
    return v_lead;
  end if;
  select * into v_cmd from public.biometric_device_commands where id = (v_lead->>'id')::uuid;
  if v_cmd.kind <> 'upsert_user' or not app.biometric_batch_allowed(v_dev.id, v_cmd.member_id) then
    return v_lead;
  end if;

  for v_next in
    select * from public.biometric_device_commands s
     where s.device_enrollment_id = v_cmd.device_enrollment_id and s.device_serial = v_serial
       and s.organization_id = v_dev.organization_id and s.integration_id = v_cmd.integration_id
       and s.member_id = v_cmd.member_id and s.enrollment_id = v_cmd.enrollment_id
       and s.status = 'queued' and s.kind in ('authorize_user', 'enroll_face', 'enroll_fingerprint')
       and s.inventory_verified_at is not null
     order by case s.kind when 'authorize_user' then 0 else 1 end, s.created_at, s.device_cmd_id
     for update skip locked
  loop
    continue when v_next.kind <> 'authorize_user' and v_has_scan;  -- one scan per reply
    update public.biometric_device_commands
       set status = 'sent', sent_at = now(), attempts = attempts + 1, batch_lead_id = v_cmd.id
     where id = v_next.id;
    if app.biometric_credential_of(v_next.kind) is not null then
      v_has_scan := true;
      perform app.biometric_set_device_credential(v_dev.id, v_next.enrollment_id,
        app.biometric_credential_of(v_next.kind), 'awaiting_device');
    end if;
    v_batch := v_batch || jsonb_build_array(jsonb_build_object('id', v_next.id,
      'device_cmd_id', v_next.device_cmd_id, 'command', v_next.command_text, 'kind', v_next.kind));
  end loop;

  if jsonb_array_length(v_batch) > 0 then
    update app.biometric_batch_trials set used_at = coalesce(used_at, clock_timestamp())
     where device_id = v_dev.id and member_id = v_cmd.member_id;
  end if;
  return v_lead || jsonb_build_object('batch', v_batch);
end $$;

revoke all on function app.biometric_batch_allowed(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_biometric_command_batch(text) from public, anon, authenticated;
grant execute on function app.biometric_batch_allowed(uuid, uuid) to service_role;
grant execute on function public.claim_biometric_command_batch(text) to service_role;
commit;
