-- Read-only verification for 0166.
with checks(name,pass) as (values
 ('explicit device model columns exist',
  exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_devices' and column_name='device_model')
  and exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_devices' and column_name='validity_command_profile')
  and exists(select 1 from information_schema.columns where table_schema='public' and table_name='biometric_devices' and column_name='validity_profile_verified_at')),
 ('production X990 is explicitly identified and gated',
  not exists(select 1 from public.biometric_devices where serial='CUB7254300216') or exists(
   select 1 from public.biometric_devices where serial='CUB7254300216' and device_model='eSSL X990'
    and push_dialect='tna' and validity_command_profile='tna_expires_v1' and validity_profile_verified_at is not null)),
 ('X990 uses the proven sparse fields',
  not exists(select 1 from public.biometric_devices where serial='CUB7254300216') or (select
   app.biometric_validity_text_for(id,'TEST1',date '2026-11-01',date '2026-11-13',null)
    =E'DATA UPDATE USERINFO PIN=TEST1\tExpires=1\tStartDatetime=2026-11-01 00:00:00\tEndDatetime=2026-11-13 23:59:59'
   from public.biometric_devices where serial='CUB7254300216')),
 ('AC Push command is unchanged',app.biometric_validity_text('TEST1',date '2026-11-01',date '2026-11-13',null)
   =E'DATA UPDATE user Pin=TEST1\tStartTime=20261101\tEndTime=20261113'),
 ('serial prefixes are not used for selection',pg_get_functiondef(
   'app.biometric_validity_text_for(uuid,text,date,date,text)'::regprocedure) not similar to '%(CUB|ZAM|NYU)%'),
 ('queue uses model-aware builders',pg_get_functiondef('app.queue_member_validity(uuid,text)'::regprocedure)
   like '%biometric_upsert_text_for_device%' and pg_get_functiondef('app.queue_member_validity(uuid,text)'::regprocedure)
   like '%biometric_validity_text_for%'),
 ('reconciliation includes verified T&A',pg_get_functiondef('app.reconcile_biometric_validity(uuid)'::regprocedure)
   like '%biometric_validity_supported%'),
 ('helpers are private',not has_function_privilege('anon','app.biometric_validity_text_for(uuid,text,date,date,text)','execute')
   and not has_function_privilege('authenticated','app.biometric_validity_text_for(uuid,text,date,date,text)','execute'))
)
select name,case when pass then 'PASS' else 'FAIL' end result from checks order by name;
