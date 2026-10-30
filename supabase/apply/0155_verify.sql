-- Read-only. One result table.
select check_name, passed from (values
 ('removal no longer needs a firmware acceptance flag',
   pg_get_functiondef('app.biometric_removal_supported(uuid)'::regprocedure) not like '%scoped_removal_firmware%'),
 ('removal still requires an active, non-quarantined device',
   pg_get_functiondef('app.biometric_removal_supported(uuid)'::regprocedure) like '%writes_quarantined_at is null%'
   and pg_get_functiondef('app.biometric_removal_supported(uuid)'::regprocedure) like '%status=''active''%'),
 ('function is not callable by client roles',
   not has_function_privilege('anon','app.biometric_removal_supported(uuid)','execute')
   and not has_function_privilege('authenticated','app.biometric_removal_supported(uuid)','execute'))
) t(check_name, passed);
