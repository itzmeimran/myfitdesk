begin;
-- WhatsApp credit purchases get a real invoice number and an at-most-once
-- receipt email.
--
-- The number comes from the SAME platform sequence subscription invoices use
-- (next_platform_invoice_number, MFD-YYYY-NNNNN): both are "a gym owner paid
-- MyFitDesk", and one gapless book is what an accountant expects. Keeping the
-- two products in separate tables is unchanged — only the numbering is shared.
--
-- Allocation happens in ONE statement (attach_whatsapp_credit_invoice) and only
-- for a purchase that has actually succeeded, so a number is never burned on
-- a checkout that was abandoned, and calling it again returns the same number.
--
-- receipt_claimed_at is the at-most-once guard for the receipt email: Razorpay
-- can settle a purchase through the verify action AND the webhook, and the
-- email must go out once. Same shape as platform_payments.receipt_claimed_at.

alter table public.whatsapp_credit_purchases
  add column if not exists invoice_number text,
  add column if not exists receipt_claimed_at timestamptz;

create unique index if not exists whatsapp_credit_purchases_invoice_uq
  on public.whatsapp_credit_purchases (invoice_number)
  where invoice_number is not null;

create or replace function public.attach_whatsapp_credit_invoice(p_purchase_id uuid)
returns text
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_number text;
begin
  update public.whatsapp_credit_purchases
     set invoice_number = public.next_platform_invoice_number()
   where id = p_purchase_id
     and status = 'succeeded'
     and invoice_number is null
  returning invoice_number into v_number;

  if v_number is null then
    -- Already numbered (or not a succeeded purchase): hand back what is there.
    select invoice_number into v_number
      from public.whatsapp_credit_purchases
     where id = p_purchase_id and status = 'succeeded';
  end if;
  return v_number;
end;
$$;

-- Both revokes: PUBLIC alone is not enough on Supabase (default privileges
-- grant anon/authenticated directly). Only the service role numbers invoices.
revoke execute on function public.attach_whatsapp_credit_invoice(uuid) from public, anon, authenticated;
grant execute on function public.attach_whatsapp_credit_invoice(uuid) to service_role;

commit;
