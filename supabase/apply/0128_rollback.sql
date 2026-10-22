-- 0128 roll-back — Smart Access: stop telling the relay's front desk about queued commands.
-- Paste into the SQL Editor. Safe to run twice. Removes only what 0128 added; commands are still
-- queued exactly as before, and the relay's once-a-minute heartbeat hands them over.
-- It leaves the Vault secrets (essl_desk_url, essl_desk_secret) in place. To remove them as well:
--   delete from vault.secrets where name in ('essl_desk_url', 'essl_desk_secret');

begin;
drop trigger if exists signal_device_desk on public.biometric_device_commands;
drop function if exists app.signal_device_desk();
commit;

-- Check: this returns two rows of 'removed'.
select 'trigger' as thing, case when exists (select 1 from pg_trigger where tgname = 'signal_device_desk' and not tgisinternal) then 'STILL THERE' else 'removed' end as state
union all
select 'function', case when to_regprocedure('app.signal_device_desk()') is null then 'removed' else 'STILL THERE' end;
