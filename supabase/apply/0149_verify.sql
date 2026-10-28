-- Read-only (the only thing it creates is a temp table that vanishes with the session).
-- Safe to run before or after 0149 on dev pgedlnxuuelmtpmbkdwm. FAILs before the migration,
-- all PASS after it. The final SELECT is the single result table.
drop table if exists pg_temp.v0149;
create temp table v0149(check_name text, passed boolean);

do $verify$
declare
  v_queue regprocedure := to_regprocedure('app.queue_member_validity(uuid,text)');
  v_guard regprocedure := to_regprocedure('app.biometric_command_identity_guard()');
  v_text4 regprocedure := to_regprocedure('app.biometric_validity_text(text,date,date,text)');
  v_member_name regprocedure := to_regprocedure('app.biometric_member_device_name(uuid,uuid)');
  v_sync regprocedure := to_regprocedure('app.biometric_member_name_sync()');
  v_ok boolean;
begin
  insert into v0149 values
   ('device gate columns', (select count(*) = 2 from information_schema.columns where table_schema='public' and table_name='biometric_devices'
       and column_name in ('name_update_firmware','name_update_verified_at'))),
   ('enrollment name columns', (select count(*) = 2 from information_schema.columns where table_schema='public' and table_name='biometric_device_enrollments'
       and column_name in ('desired_name','confirmed_name'))),
   ('command name column', exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_device_commands' and column_name='device_name')),
   ('trial table is private (RLS, no policies, no client grants)',
       to_regclass('app.biometric_name_trials') is not null
       and coalesce((select relrowsecurity from pg_class where oid=to_regclass('app.biometric_name_trials')),false)
       and not exists(select 1 from pg_policies where schemaname='app' and tablename='biometric_name_trials')
       and not coalesce(has_table_privilege('authenticated', to_regclass('app.biometric_name_trials'), 'select'),true)),
   ('all new functions exist', to_regprocedure('app.biometric_name_for_device(text,text)') is not null
       and v_member_name is not null and v_text4 is not null and v_sync is not null
       and to_regprocedure('app.biometric_name_confirm()') is not null),
   ('no client role can run the new functions',
       v_member_name is not null and v_text4 is not null and v_sync is not null
       and not has_function_privilege('anon', v_member_name, 'execute')
       and not has_function_privilege('authenticated', v_member_name, 'execute')
       and not has_function_privilege('authenticated', v_text4, 'execute')
       and not has_function_privilege('authenticated', v_sync, 'execute')),
   ('queue function carries the name', v_queue is not null and pg_get_functiondef(v_queue) like '%biometric_member_device_name%'
       and pg_get_functiondef(v_queue) like '%device_name%'),
   ('command guard carries the name', v_guard is not null and pg_get_functiondef(v_guard) like '%biometric_member_device_name%'),
   ('rename trigger on members', exists(select 1 from pg_trigger where tgname='biometric_member_name_sync'
       and tgrelid='public.members'::regclass and not tgisinternal)),
   ('confirm trigger on commands', exists(select 1 from pg_trigger where tgname='biometric_name_confirm'
       and tgrelid='public.biometric_device_commands'::regclass and not tgisinternal));

  begin
    execute $q$select app.biometric_name_for_device('Ruth', 'O''Neil-Smith') = 'Ruth O''Neil-Smith'$q$ into v_ok;
  exception when others then v_ok := false; end;
  insert into v0149 values ('name cleaned like creation does', coalesce(v_ok, false));

  begin
    execute $q$select length(app.biometric_name_for_device('Abcdefghijklmnop', 'Qrstuvwxyzabcdef')) <= 24$q$ into v_ok;
  exception when others then v_ok := false; end;
  insert into v0149 values ('name capped at 24 characters', coalesce(v_ok, false));

  begin
    execute $q$select app.biometric_name_for_device('राम', 'शर्मा') is null and app.biometric_name_for_device(null, null) is null$q$ into v_ok;
  exception when others then v_ok := false; end;
  insert into v0149 values ('a name with no usable characters is never sent', coalesce(v_ok, false));

  begin
    execute $q$select app.biometric_validity_text('TEST', date '2026-10-01', date '2026-10-31', null)
        = app.biometric_validity_text('TEST', date '2026-10-01', date '2026-10-31')
        and app.biometric_validity_text('TEST', date '2026-10-01', date '2026-10-31') not like '%Name=%'$q$ into v_ok;
  exception when others then v_ok := false; end;
  insert into v0149 values ('update without a name is unchanged (no Name=)', coalesce(v_ok, false));

  begin
    execute $q$select app.biometric_validity_text('TEST', date '2026-10-01', date '2026-10-31', 'Ruth Khan')
        = app.biometric_validity_text('TEST', date '2026-10-01', date '2026-10-31') || E'\tName=Ruth Khan'$q$ into v_ok;
  exception when others then v_ok := false; end;
  insert into v0149 values ('update with a name adds only the name', coalesce(v_ok, false));

  begin
    perform app.biometric_validity_text('TEST', date '2026-10-01', date '2026-10-31', E'Ruth\tPrivilege=14');
    v_ok := false;
  exception when sqlstate '22023' then v_ok := true; when others then v_ok := false; end;
  insert into v0149 values ('a name that could inject another field is refused', coalesce(v_ok, false));
end
$verify$;

select check_name, case when passed then 'PASS' else 'FAIL' end as result
from pg_temp.v0149 order by check_name;
