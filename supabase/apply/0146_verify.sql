-- Read-only structural check on dev after 0146; no trial is armed by migration.
select name, passed from (values
  ('private trial table', to_regclass('app.biometric_validity_trials') is not null),
  ('trial table uses RLS', coalesce((select relrowsecurity from pg_class
    where oid=to_regclass('app.biometric_validity_trials')),false)),
  ('no user trial policies', not exists(select 1 from pg_policies
    where schemaname='app' and tablename='biometric_validity_trials')),
  ('exact command and firmware check',
    pg_get_functiondef('app.biometric_validity_trial_allowed(uuid)'::regprocedure)
      like '%t.command_id=p_command%'
    and pg_get_functiondef('app.biometric_validity_trial_allowed(uuid)'::regprocedure)
      like '%d.firmware=t.firmware%'),
  ('claim keeps general gate and scopes the exception',
    pg_get_functiondef('public.claim_next_biometric_command(text)'::regprocedure)
      like '%app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id)%'),
  ('migration armed no trial', not exists(select 1 from app.biometric_validity_trials))
) checks(name,passed);
