-- READ ONLY. DEV pgedlnxuuelmtpmbkdwm after 0101. No Vault values or headers.
begin read only;
select jsonb_build_object(
  'service_role_app_usage', has_schema_privilege('service_role','app','USAGE'),
  'journal_present', to_regclass('app.platform_autopay_dispatch') is not null,
  'journal_rls', (select relrowsecurity from pg_class where oid='app.platform_autopay_dispatch'::regclass),
  'private_dispatcher', not has_function_privilege('anon','app.dispatch_platform_autopay_prices(boolean)','EXECUTE')
    and not has_function_privilege('authenticated','app.dispatch_platform_autopay_prices(boolean)','EXECUTE')
    and not has_function_privilege('service_role','app.dispatch_platform_autopay_prices(boolean)','EXECUTE'),
  'wake_trigger_count', (select count(*) from pg_trigger where not tgisinternal
    and tgname in ('platform_package_autopay_worker_wake','platform_offer_autopay_worker_wake','platform_operation_autopay_worker_wake')),
  'job', (select jsonb_build_object('jobid',jobid,'schedule',schedule,'active',active,
    'uses_dispatcher',command='select app.dispatch_platform_autopay_prices();')
    from cron.job where jobname='reconcile-platform-autopay-prices'),
  'journal', (select jsonb_build_object('request_id',request_id,'requested_at',requested_at,'wake_at',wake_at,
    'retry_not_before',retry_not_before,'failures',failures,'last_status',last_status,'last_error',last_error)
    from app.platform_autopay_dispatch where singleton)
) as autopay_event_dispatch_verification;
commit;
