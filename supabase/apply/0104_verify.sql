-- Read-only verification after applying 0104 to the intended project.
select p.proname, not p.prosecdef as uses_caller_permissions, p.proconfig,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_can_execute,
  has_function_privilege('anon', p.oid, 'execute') as anon_can_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'sell_membership_with_payment_write';
-- Expected: one row; caller permissions=true; search_path="";
-- authenticated=true; anon=false. The rollback tests run locally in PGlite.
