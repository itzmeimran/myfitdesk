-- Safe to run before or after 0146 on dev pgedlnxuuelmtpmbkdwm.
-- All PASS means the migration is present. FAIL means apply 0146, then rerun.
with definitions as (
  select pg_get_functiondef(to_regprocedure('app.biometric_validity_trial_allowed(uuid)')) as trial_fn,
         pg_get_functiondef(to_regprocedure('public.claim_next_biometric_command(text)')) as claim_fn
), checks as (
  select 'private trial table' as check_name,
         to_regclass('app.biometric_validity_trials') is not null as passed
  union all select 'trial table uses RLS',
         coalesce((select relrowsecurity from pg_class
                   where oid=to_regclass('app.biometric_validity_trials')),false)
  union all select 'no user trial policies',
         not exists(select 1 from pg_policies
                    where schemaname='app' and tablename='biometric_validity_trials')
  union all select 'exact command and firmware check',
         coalesce(trial_fn like '%t.command_id=p_command%'
           and trial_fn like '%d.firmware=t.firmware%',false) from definitions
  union all select 'claim keeps general gate and scopes exception',
         coalesce(claim_fn like '%app.biometric_validity_supported(v_dev.id) or app.biometric_validity_trial_allowed(id)%',false)
         from definitions
)
select check_name, case when passed then 'PASS' else 'FAIL' end as result
from checks order by check_name;
