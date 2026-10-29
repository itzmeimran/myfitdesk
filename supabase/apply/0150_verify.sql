-- Read-only checks after applying 0150 (RFID card enrollment accepts letter device IDs).
-- One result table, because the SQL Editor shows only the last result.
with fn as (
  select pg_get_functiondef(to_regprocedure('public.queue_card_enrollment(uuid,uuid)')) as def
), checks as (
  select 'card_queue_rpc_exists' as name, to_regprocedure('public.queue_card_enrollment(uuid,uuid)') is not null as passed
  union all
  select 'accepts_letter_ids', coalesce((select def like '%[A-Za-z0-9][A-Za-z0-9_-]{0,31}%' from fn), false)
  union all
  select 'no_digits_only_rule', coalesce((select def not like '%[0-9]{1,9}%' from fn), false)
  union all
  select 'waits_for_device_removal', coalesce((select def like '%Device removal is still finishing%' from fn), false)
  union all
  select 're_enables_removed_identity', coalesce((select def like '%disabled_reason in(''removed'',''missing'')%' from fn), false)
  union all
  select 'separate_disabled_message', coalesce((select def like '%Link this member to this device again before enrolling%' from fn), false)
  union all
  select 'card_command_text_unchanged', coalesce((select def like '%ENROLL_INFO TYPE=0%' and def like '%RETRY=3%MODE=1%' from fn), false)
  union all
  select 'anon_cannot_execute', not has_function_privilege('anon','public.queue_card_enrollment(uuid,uuid)','execute')
  union all
  select 'authenticated_can_execute', has_function_privilege('authenticated','public.queue_card_enrollment(uuid,uuid)','execute')
)
select name, passed from checks order by name;
