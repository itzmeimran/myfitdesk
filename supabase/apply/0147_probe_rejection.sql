-- Focused dev probe: proves the real queue trigger rejects a fingerprint
-- insert for the paused device. The attempted row never reaches the table.
do $$
begin
  begin
    insert into public.biometric_device_commands(
      organization_id, integration_id, device_serial, kind,
      enrollment_id, member_id, command_text
    )
    select organization_id, integration_id, device_serial, kind,
      enrollment_id, member_id, command_text
    from public.biometric_device_commands
    where device_serial='NYU7252101091' and kind='enroll_fingerprint'
    order by created_at desc
    limit 1;
    raise exception 'The paused fingerprint command was accepted.';
  exception when sqlstate '22023' then
    if sqlerrm <> 'Fingerprint enrollment is temporarily paused for this device.' then
      raise;
    end if;
  end;
end;
$$;
select 'paused fingerprint command rejected' as name, 'PASS' as result;
