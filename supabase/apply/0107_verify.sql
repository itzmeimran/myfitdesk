select
  has_schema_privilege('authenticated', 'app', 'USAGE') as authenticated_has_usage_ok,
  has_function_privilege('authenticated', 'app.current_user_org_ids()', 'EXECUTE') as org_ids_executable_ok;
