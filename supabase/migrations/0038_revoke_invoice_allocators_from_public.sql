-- Follow-up to 0036. Its closing `revoke execute ... from anon` was a no-op,
-- and this is the correction rather than an edit to 0036, matching this
-- project's convention of never rewriting an already-applied migration.
--
-- Why it did nothing: Postgres grants EXECUTE on every newly created function
-- to PUBLIC by default, and `anon` inherits from PUBLIC. Revoking the
-- role-specific grant that `anon` never actually held changed nothing —
-- confirmed by querying has_function_privilege() right after 0036 applied,
-- which still reported `anon` as able to call next_invoice_number through
-- /rest/v1/rpc/. This is worth remembering: on a SECURITY DEFINER function,
-- `revoke ... from anon` is almost always the wrong statement, and it fails
-- silently.
--
-- The grant has to come off PUBLIC and then be handed back explicitly.
-- `authenticated` must keep it: allocateInvoiceNumber (features/payments/
-- invoice-number.ts) calls this through the caller's own RLS-scoped client on
-- every immediately-succeeding payment, so revoking it there would stop cash,
-- card, bank-transfer and cheque payments recording at all.

revoke execute on function public.next_invoice_number(uuid, uuid, text) from public;
grant execute on function public.next_invoice_number(uuid, uuid, text) to authenticated, service_role;

-- The platform allocator is only ever reached from the service client
-- (settlePlatformPayment), so it needs no `authenticated` grant at all.
revoke execute on function public.next_platform_invoice_number() from public;
grant execute on function public.next_platform_invoice_number() to service_role;
