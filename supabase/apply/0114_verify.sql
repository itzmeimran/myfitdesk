-- Read-only checks. Run on the explicitly intended environment after 0114.
select p.proname, not p.prosecdef as security_invoker,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
  not has_function_privilege('anon', p.oid, 'execute') as anon_denied,
  p.proconfig
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in
  ('cancel_unpaid_membership_term', 'void_recorded_payment_and_cancel_term');
