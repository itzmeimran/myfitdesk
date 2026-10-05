-- 0001 revoked every privilege on schema app from anon/authenticated, and later
-- migrations only ever granted USAGE back to service_role. 0104's
-- sell_membership_with_payment_write is SECURITY INVOKER and calls app.* helpers
-- directly, so on a database that still has 0001's state a signed-in owner gets
-- "permission denied for schema app" (42501) when adding a paid member.
-- Prod already has USAGE for authenticated; this brings any other project in line.
-- USAGE only lets the role resolve names in the schema; each app.* function keeps
-- its own EXECUTE grants, so nothing new becomes callable by itself.
grant usage on schema app to authenticated;
