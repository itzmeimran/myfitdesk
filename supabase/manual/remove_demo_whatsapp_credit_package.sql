-- Remove the temporary INR 2 WhatsApp-credit package from the customer UI.
--
-- This archives rather than deletes it. Existing checkout attempts keep
-- their package reference and financial history, while the application only
-- lists status='active' packages and therefore stops offering it immediately.
-- `price_minor` is paise, so INR 2.00 = 200.
--
-- Safe to run more than once. It aborts if more than one active INR 2 package
-- exists, because that would need a human choice instead of a broad update.

begin;

do $$
declare
  v_matches integer;
begin
  select count(*)
    into v_matches
    from public.whatsapp_credit_packages
   where currency = 'INR'
     and price_minor = 200
     and status = 'active';

  if v_matches > 1 then
    raise exception
      'Found % active INR 2 WhatsApp credit packages; archive the intended package by code instead.',
      v_matches;
  end if;
end
$$;

update public.whatsapp_credit_packages
   set status = 'archived'
 where currency = 'INR'
   and price_minor = 200
   and status = 'active';

commit;

-- Verification: this should return zero rows.
select id, code, name, credits, price_minor, currency, status
  from public.whatsapp_credit_packages
 where currency = 'INR'
   and price_minor = 200
   and status = 'active';
