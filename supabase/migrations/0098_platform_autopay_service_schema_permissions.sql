-- DEV first. Existing AutoPay SECURITY INVOKER RPCs call private app helpers.
-- BYPASSRLS does not grant schema USAGE. Missing USAGE blocks plan setup and
-- recurring status/price reconciliation with "permission denied for schema app".
-- Grant only the trusted service role; no new anon/authenticated permissions,
-- exposed schemas, SECURITY DEFINER wrappers or entitlement/payment changes.
begin;
grant usage on schema app to service_role;
commit;
