-- Same trap as 0038, from the other direction. In 0039 the closing
-- `revoke execute ... from public` was not enough: Supabase ships
-- `alter default privileges ... grant execute on functions to anon,
-- authenticated, service_role`, so a newly created function gets EXPLICIT
-- role grants as well as the implicit PUBLIC one. Revoking PUBLIC leaves the
-- explicit grants untouched, and has_function_privilege() still reported both
-- anon and authenticated as able to call consume_rate_limit.
--
-- That mattered here: the rate-limit key is caller-supplied, so any signed-in
-- user able to call this could exhaust another organization's bucket just by
-- guessing its id — turning the abuse control into an abuse vector.
--
-- The lesson for this codebase: locking down a function needs BOTH revokes,
-- and it must be confirmed with has_function_privilege() afterwards rather
-- than trusting that the statement did what it reads like. Both times this
-- was written it looked correct and did nothing.

revoke execute on function public.consume_rate_limit(text, integer, integer) from anon, authenticated;
revoke execute on function public.prune_rate_limits() from anon, authenticated;

-- Re-assert for the 0036/0038 allocators too, in case default privileges
-- re-granted them on the `create or replace` in 0036.
revoke execute on function public.next_invoice_number(uuid, uuid, text) from anon;
revoke execute on function public.next_platform_invoice_number() from anon, authenticated;
