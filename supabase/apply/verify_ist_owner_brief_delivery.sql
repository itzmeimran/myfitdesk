-- Read-only verification for the IST and protected-cron migrations.
-- Run in DEV Supabase SQL Editor (project pgedlnxuuelmtpmbkdwm).
-- This does not change settings, schedule jobs, send messages or expose secrets.
with expected_jobs(jobname, route) as (
  values
    ('discover-owner-whatsapp-notifications', '/api/cron/owner-whatsapp-automations'),
    ('drain-whatsapp-queue', '/api/cron/whatsapp-queue'),
    ('process-whatsapp-scheduled-campaigns', '/api/cron/whatsapp-campaigns')
), expected_defaults(table_name, column_name, expected) as (
  values
    ('organizations', 'default_timezone', '''Asia/Kolkata''::text'),
    ('branches', 'timezone', '''Asia/Kolkata''::text'),
    ('owner_whatsapp_automation_settings', 'daily_brief_time', '''06:00:00''::time without time zone')
), expected_constraints(table_name, constraint_name, expected_expression) as (
  values
    ('organizations', 'organizations_ist_timezone_check', '(default_timezone = ''Asia/Kolkata''::text)'),
    ('branches', 'branches_ist_timezone_check', '(timezone = ''Asia/Kolkata''::text)'),
    ('owner_whatsapp_automation_settings', 'owner_whatsapp_daily_brief_time_check',
      '((daily_brief_time >= ''00:00:00''::time without time zone) AND (daily_brief_time < ''24:00:00''::time without time zone))')
), checks(section, check_name, ok, details) as (
  select 'MIGRATION', 'Migration recorded as applied',
    exists (select 1 from supabase_migrations.schema_migrations where version = '20261001065427'),
    '20261001065427_ist_owner_brief_delivery'

  union all
  select 'MIGRATION', 'Protected cron migration recorded as applied',
    exists (select 1 from supabase_migrations.schema_migrations where version = '20261001073045'),
    '20261001073045_whatsapp_cron_protection_bypass'

  union all
  select 'MIGRATION', d.table_name || '.' || d.column_name || ' default',
    coalesce(c.column_default = d.expected, false),
    'Actual: ' || coalesce(c.column_default, 'MISSING') || '; expected: ' || d.expected
  from expected_defaults d
  left join information_schema.columns c
    on c.table_schema = 'public' and c.table_name = d.table_name and c.column_name = d.column_name

  union all
  select 'MIGRATION', e.constraint_name,
    coalesce(c.convalidated and c.contype = 'c' and
      regexp_replace(pg_get_expr(c.conbin, c.conrelid), '\s+', '', 'g') =
      regexp_replace(e.expected_expression, '\s+', '', 'g'), false),
    coalesce(pg_get_constraintdef(c.oid), 'MISSING')
  from expected_constraints e
  left join pg_constraint c
    on c.conrelid = to_regclass('public.' || e.table_name) and c.conname = e.constraint_name

  union all
  select 'MIGRATION', 'Existing organizations use IST',
    not exists (select 1 from public.organizations where default_timezone is distinct from 'Asia/Kolkata'),
    'All existing organization timezone values must be Asia/Kolkata'

  union all
  select 'MIGRATION', 'Existing branches use IST',
    not exists (select 1 from public.branches where timezone is distinct from 'Asia/Kolkata'),
    'All existing branch timezone values must be Asia/Kolkata'

  union all
  select 'MIGRATION', e.jobname,
    coalesce(j.active and j.schedule = '* * * * *'
      and j.command like '%net.http_get(%'
      and position(e.route in j.command) > 0
      and j.command like '%myfitdesk_base_url%'
      and j.command like '%cron_secret%'
      and j.command like '%vercel_protection_bypass%'
      and j.command like '%x-vercel-protection-bypass%'
      and j.command like '%Authorization%', false),
    'Active: ' || coalesce(j.active::text, 'MISSING') || '; schedule: ' || coalesce(j.schedule, 'MISSING')
      || '; expected: every minute, GET, ' || e.route || ', Vault authentication and optional protection bypass'
  from expected_jobs e
  left join cron.job j on j.jobname = e.jobname

  union all
  select 'CONFIG', 'Scheduler targets the dev website',
    exists (select 1 from vault.decrypted_secrets where name = 'myfitdesk_base_url'
      and rtrim(decrypted_secret, '/') = 'https://dev.myfitdesk.app'),
    'Actual: ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'), 'MISSING')

  union all
  select 'CONFIG', 'Cron secret exists',
    exists (select 1 from vault.decrypted_secrets where name = 'cron_secret' and length(trim(decrypted_secret)) > 0),
    'Value is deliberately hidden; it must match CRON_SECRET on the dev deployment'

  union all
  select 'CONFIG', 'Dev automation bypass token exists',
    exists (select 1 from vault.decrypted_secrets where name = 'vercel_protection_bypass' and length(trim(decrypted_secret)) > 0),
    'Value is deliberately hidden; needed for protected Vercel deployments'

  union all
  select 'DELIVERY', 'Recent HTTP responses are successful JSON',
    (select count(*) = 3 and bool_and(status_code = 200 and not coalesce(timed_out, false)
      and content ~ '^\s*\{')
      from (select status_code, timed_out, content from net._http_response
        where created > now() - interval '2 minutes' order by created desc limit 3) r),
    'Latest three pg_net responses within two minutes must be HTTP 200 JSON; HTML sign-in pages do not count. This checks transport, not WhatsApp delivery.'
)
select section,
  case when ok then 'PASS' when section = 'MIGRATION' then 'FAIL' else 'WARN' end as result,
  check_name, details
from checks
order by case when section = 'MIGRATION' then 1 when section = 'CONFIG' then 2 else 3 end, check_name;
