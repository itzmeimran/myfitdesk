-- 0152 verify. Read-only: one PASS/FAIL table.
select * from (values
  ('command batch column', exists(select 1 from information_schema.columns where table_schema='public'
     and table_name='biometric_device_commands' and column_name='batch_lead_id')),
  ('device gate columns', (select count(*) = 2 from information_schema.columns where table_schema='public'
     and table_name='biometric_devices' and column_name in ('batch_commands_firmware','batch_commands_verified_at'))),
  ('trial table is private (RLS on, no policies)', exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where n.nspname='app' and c.relname='biometric_batch_trials' and c.relrowsecurity)
     and not exists(select 1 from pg_policies where schemaname='app' and tablename='biometric_batch_trials')),
  ('batch claim exists', to_regprocedure('public.claim_biometric_command_batch(text)') is not null),
  ('anon cannot claim', not coalesce(has_function_privilege('anon', to_regprocedure('public.claim_biometric_command_batch(text)'), 'execute'), true)),
  ('authenticated cannot claim', not coalesce(has_function_privilege('authenticated', to_regprocedure('public.claim_biometric_command_batch(text)'), 'execute'), true)),
  ('service role can claim', coalesce(has_function_privilege('service_role', to_regprocedure('public.claim_biometric_command_batch(text)'), 'execute'), false)),
  ('off by default: no device accepted', not exists(select 1 from public.biometric_devices d where to_jsonb(d)->>'batch_commands_verified_at' is not null))
) v(check_name, passed)
order by 1;
