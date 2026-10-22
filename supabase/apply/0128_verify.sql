-- 0128 Smart Access: signal the relay's front desk — read-only verification. Paste into the
-- SQL Editor of each project. Returns ONE result table of PASS/FAIL rows. Changes nothing.
-- The last two rows check the Vault secrets exist; they FAIL until you create them (see 0128).

with checks(section, check_name, ok) as (
  values
  ('prerequisites', '0122 is applied (the command queue exists)',
    to_regclass('public.biometric_device_commands') is not null),
  ('trigger', 'queueing a command signals the relay: an after-insert trigger on the queue',
    exists (select 1 from pg_trigger where tgname = 'signal_device_desk' and tgrelid = to_regclass('public.biometric_device_commands')
              and not tgisinternal)),
  ('trigger', 'the signal function is SECURITY DEFINER with a pinned search_path and not callable by clients',
    exists (select 1 from pg_proc p where p.oid = to_regprocedure('app.signal_device_desk()')
              and p.prosecdef and p.proconfig::text like '%search_path%')
    and not has_function_privilege('authenticated', to_regprocedure('app.signal_device_desk()'), 'execute')
    and not has_function_privilege('anon', to_regprocedure('app.signal_device_desk()'), 'execute')),
  ('trigger', 'it can never block queueing a command (errors are swallowed) and sends only the serial',
    exists (select 1 from pg_proc where oid = to_regprocedure('app.signal_device_desk()')
              and pg_get_functiondef(oid) like '%exception when others%'
              and pg_get_functiondef(oid) like '%jsonb_build_object(''serial'', new.device_serial)%')),
  ('transport', 'the pg_net extension is installed',
    exists (select 1 from pg_extension where extname = 'pg_net')),
  ('vault', 'the relay address is stored in Vault as essl_desk_url',
    exists (select 1 from vault.decrypted_secrets where name = 'essl_desk_url' and nullif(trim(decrypted_secret), '') is not null)),
  ('vault', 'the shared secret is stored in Vault as essl_desk_secret',
    exists (select 1 from vault.decrypted_secrets where name = 'essl_desk_secret' and nullif(trim(decrypted_secret), '') is not null))
)
select section, check_name, case when coalesce(ok, false) then 'PASS' else 'FAIL' end as result
from checks
order by (case when coalesce(ok, false) then 1 else 0 end), section, check_name;
